import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildActionPrompt as generateActionPrompt,
  buildMapAdvancePrompt as generateMapAdvancePrompt,
  buildMapToSpecPrompt as generateMapToSpecPrompt,
  buildParentClosePrompt as generateParentClosePrompt,
  buildSpecImplementPrompt as generateSpecImplementPrompt,
  buildSpecSplitPrompt,
  buildSpecSupplementPrompt as generateSpecSupplementPrompt,
  buildShortcutPrompt as generateShortcutPrompt,
  handoffTimestamp,
} from '../actions.mjs';
import { buildCopyPrompt as generateCopyPrompt } from '../prompts.mjs';
import { loadPromptConfiguration } from '../prompt-templates.mjs';
import { createPanelServer } from '../server.mjs';

// 测试数据目录固定在系统临时目录（os.tmpdir() 读取 TEMP）下，
// 套件结束即删除，绝不写进扩展安装目录。
const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-suite-data-'));
after(() => rm(suiteDataDirectory, { recursive: true, force: true }));

const extensionDirectory = fileURLToPath(new URL('..', import.meta.url));
const defaultPromptConfiguration = (await loadPromptConfiguration(extensionDirectory)).config;
const buildActionPrompt = (item, configuration = defaultPromptConfiguration) => generateActionPrompt(item, configuration);
const buildMapAdvancePrompt = (item, configuration = defaultPromptConfiguration, root = '') => (
  generateMapAdvancePrompt(item, configuration, root)
);
const buildMapToSpecPrompt = (item, configuration = defaultPromptConfiguration, root = '') => (
  generateMapToSpecPrompt(item, configuration, root)
);
const buildParentClosePrompt = (item, configuration = defaultPromptConfiguration, root = '') => (
  generateParentClosePrompt(item, configuration, root)
);
const buildSpecImplementPrompt = (item, configuration = defaultPromptConfiguration, root = '') => (
  generateSpecImplementPrompt(item, configuration, root)
);
const buildSpecSupplementPrompt = (item, configuration = defaultPromptConfiguration, root = '') => (
  generateSpecSupplementPrompt(item, configuration, root)
);
const buildShortcutPrompt = (kind, options = {}, configuration = defaultPromptConfiguration) => (
  generateShortcutPrompt(kind, options, configuration)
);
const buildCopyPrompt = (kind, root, configuration = defaultPromptConfiguration) => (
  generateCopyPrompt(kind, root, configuration)
);

function ticket(overrides = {}) {
  return {
    id: 'ticket:.scratch/demo/issues/20-example.md',
    relativePath: '.scratch/demo/issues/20-example.md',
    kind: 'ticket',
    ticketNumber: '20',
    typeLabel: '实施票',
    ticketType: 'task',
    title: '示例票据',
    status: 'ready-for-agent',
    assignee: '未记录',
    blockedBy: [],
    blocked: false,
    labels: ['ready-for-agent'],
    parentKind: 'spec',
    parentId: 'parent:.scratch/demo/spec.md',
    ownershipConfirmed: true,
    recognition: '已识别',
    findings: [],
    childIds: undefined,
    contentHash: 'hash',
    ...overrides,
  };
}

function parent(overrides = {}) {
  return {
    id: 'parent:.scratch/demo/spec.md',
    relativePath: '.scratch/demo/spec.md',
    kind: 'spec',
    typeLabel: '规格',
    ticketType: null,
    title: '示例规格',
    status: 'ready-for-agent',
    assignee: '未记录',
    blockedBy: [],
    blocked: false,
    labels: [],
    parentKind: null,
    parentId: null,
    ownershipConfirmed: true,
    recognition: '已识别',
    findings: [],
    childIds: ['ticket:a', 'ticket:b'],
    childrenKnown: true,
    progress: { done: 0, total: 2, percent: 0 },
    contentHash: 'hash',
    ...overrides,
  };
}

function assertFullyExpanded(text, sample) {
  assert.doesNotMatch(text, /\{\{shared:/, sample);
  assert.doesNotMatch(text, /\{[a-zA-Z][a-zA-Z0-9]*\}/, sample);
}

test('ticket and direct spec implementation preserve the first implementation baseline', () => {
  const unsplit = parent({ progress: { done: 0, total: 0, percent: 0 }, childIds: [] });
  for (const { text } of [buildActionPrompt(ticket()), buildSpecImplementPrompt(unsplit)]) {
    assert.match(text, /首次实施前.*所属规格.*完整 Git SHA.*日期.*首票链接.*已有工作区改动/);
    assert.match(text, /未拆票规格.*直接实施/);
    assert.match(text, /沿用原基线.*无 Git.*历史起点不明.*禁止用当前 HEAD.*补猜.*覆盖/);
  }
});

test('a ready-for-agent implementation ticket gets the implement action with its path', () => {
  const result = buildActionPrompt(ticket());
  assert.equal(result.actionKind, 'implement');
  assert.equal(result.label, '实施');
  const [first, second] = result.text.split('\n');
  assert.equal(first, '/implement');
  assert.equal(second, '.scratch/demo/issues/20-example.md');
  assertFullyExpanded(result.text);
});

test('with a workspace root the ticket link is absolute and the prompt hints a session title', () => {
  const result = generateActionPrompt(ticket(), defaultPromptConfiguration, 'D:\\git\\ai\\MattSkills\\');
  const [first, second] = result.text.split('\n');
  assert.equal(first, '/implement');
  assert.equal(second, 'D:/git/ai/MattSkills/.scratch/demo/issues/20-example.md');
  assert.match(result.text, /会话标题/);
  assertFullyExpanded(result.text);
});

test('saved prompt overrides affect generated text without changing action selection', () => {
  const configuration = {
    ...defaultPromptConfiguration,
    overrides: {
      ...defaultPromptConfiguration.overrides,
      'tpl.implement': '/custom-implement\n{url}\n{{shared:firstPrinciples}}',
      specExecute: '/custom-parent\n{url}\n{closed}/{total}\n{{shared:firstPrinciples}}',
      'tpl.handoff1': '/custom-handoff\n{ts}\n{{shared:firstPrinciples}}',
      newWayfinder: defaultPromptConfiguration.templates.newWayfinder.replace('/wayfinder', '/custom-wayfinder'),
      'shared.firstPrinciples': '自定义共享原则。',
    },
  };

  const action = buildActionPrompt(ticket(), configuration);
  assert.equal(action.actionKind, 'implement');
  assert.equal(action.label, '实施');
  assert.match(action.text, /^\/custom-implement/);
  assert.match(action.text, /自定义共享原则。/);

  const entry = buildCopyPrompt('newWayfinder', 'E:\\demo', configuration);
  assert.match(entry, /^\/custom-wayfinder/);
  assert.match(entry, /E:\\demo/);
  assert.match(entry, /自定义共享原则。/);

  const parentAction = buildActionPrompt(parent(), configuration);
  assert.equal(parentAction.actionKind, 'specExecute');
  assert.match(parentAction.text, /^\/custom-parent/);
  assert.match(parentAction.text, /0\/2/);

  const shortcut = buildShortcutPrompt('handoff1', { timestamp: '20261124-100000-000' }, configuration);
  assert.match(shortcut.text, /^\/custom-handoff/);
  assert.match(shortcut.text, /自定义共享原则。/);
});

test('decision ticket types map to grill, research and prototype', () => {
  const cases = [
    [{ ticketType: 'grilling' }, 'grill', '盘问'],
    [{ ticketType: 'research' }, 'research', '研究'],
    [{ ticketType: 'prototype' }, 'prototype', '原型'],
  ];
  for (const [overrides, kind, label] of cases) {
    const result = buildActionPrompt(ticket({ labels: [], ...overrides }));
    assert.equal(result.actionKind, kind);
    assert.equal(result.label, label);
    assert.ok(result.text.includes('.scratch/demo/issues/20-example.md'));
    assertFullyExpanded(result.text, kind);
  }
});

test('a bug that still needs triage is diagnosed, not fixed', () => {
  const result = buildActionPrompt(ticket({ status: 'needs-triage', labels: ['bug', 'needs-triage'] }));
  assert.equal(result.actionKind, 'diagnose');
  assert.ok(result.text.startsWith('/triage'));
  assertFullyExpanded(result.text);
});

test('a bug with no recorded Status is diagnosed, not fixed', () => {
  const result = buildActionPrompt(ticket({ status: '未记录', labels: ['bug'] }));
  assert.equal(result.actionKind, 'diagnose');
});

test('a bug past triage that is also a wayfinder decision ticket keeps its decision action', () => {
  assert.equal(buildActionPrompt(ticket({ status: 'open', labels: ['bug'], ticketType: 'grilling' })).actionKind, 'grill');
});

test('a bug past triage gets the fix action', () => {
  const result = buildActionPrompt(ticket({ status: 'open', labels: ['bug'] }));
  assert.equal(result.actionKind, 'fix');
  assert.ok(result.text.startsWith('/implement'));
  assertFullyExpanded(result.text);
});

test('nine actions expand follow-up suggestions once within existing write permissions', () => {
  for (const { text } of [
    buildActionPrompt(ticket()),
    buildActionPrompt(ticket({ status: 'open', labels: ['bug'] })),
    buildActionPrompt(ticket({ status: 'review' })),
    buildActionPrompt(ticket({ status: 'needs-triage' })),
    buildActionPrompt(ticket({ ticketType: 'research' })),
    buildActionPrompt(ticket({ ticketType: 'grilling' })),
    buildSpecSupplementPrompt(parent()),
    buildMapAdvancePrompt(exploreMap()),
    buildParentClosePrompt(parent()),
  ]) {
    assertFullyExpanded(text);
    assert.equal(text.match(/^## 后续建议$/gm)?.length, 1);
    assert.match(text, /只读.*仅在回复中.*不得写票/);
    assert.match(text, /允许写正文.*来源.*「后续建议」.*不改变验收范围/);
  }
});

test('implementation, bug fixes and spec supplements distinguish decisions from suggestions', () => {
  for (const { text } of [
    buildActionPrompt(ticket()),
    buildActionPrompt(ticket({ status: 'open', category: 'bug', labels: [] })),
    buildSpecSupplementPrompt(parent()),
  ]) {
    assertFullyExpanded(text);
    assert.match(text, /「实施期间需求变更」.*日期.*原要求.*明确决定.*影响.*验收调整/);
    assert.match(text, /新增、替换、取消.*最新明确决定/);
    assert.match(text, /未确认建议.*「后续建议」.*不改变验收范围/);
  }
});

test('Category: bug selects the bug action without a bug label', () => {
  const result = buildActionPrompt(ticket({ status: 'open', category: 'bug', labels: [] }));
  assert.equal(result.actionKind, 'fix');
});

test('a decision ticket parked at ready-for-human keeps its own action instead of the takeover', () => {
  // ready-for-human 只说「这一步必须有人参与」，不说明人要去做外部的事：
  // grilling 天生 HITL，人参与的方式是被盘问并拍板，按接手处理会把票导向「列人工清单」。
  const grilling = buildActionPrompt(ticket({ status: 'ready-for-human', ticketType: 'grilling', labels: ['wayfinder:grilling', 'enhancement', 'ready-for-human'] }));
  assert.equal(grilling.actionKind, 'grill');
  assert.equal(grilling.command, '/grilling');
  assert.ok(grilling.text.includes('/domain-modeling'));

  // prototype 同 grilling 一样是 HITL 决策票；research 才是 AFK，人工信号优先走接手。
  assert.equal(buildActionPrompt(ticket({ status: 'ready-for-human', ticketType: 'prototype', labels: [] })).actionKind, 'prototype');
  assert.equal(buildActionPrompt(ticket({ status: 'ready-for-human', ticketType: 'research', labels: [] })).actionKind, 'takeover');
  // 没有决策 Type 的票仍按接手处理，这条阶梯的原有语义不变。
  assert.equal(buildActionPrompt(ticket({ status: 'ready-for-human', ticketType: 'task', labels: [] })).actionKind, 'takeover');
});

test('an explicit task Type is not overridden by a mismatched wayfinder decision label', () => {
  const result = buildActionPrompt(ticket({
    status: 'ready-for-agent',
    ticketType: 'task',
    labels: ['wayfinder:grilling'],
  }));
  assert.equal(result.actionKind, 'implement');
  assert.equal(result.command, '/implement');
});

test('a decision ticket in review is not sent to code review', () => {
  assert.equal(buildActionPrompt(ticket({ status: 'review', ticketType: 'grilling' })).actionKind, 'grill');
  assert.equal(buildActionPrompt(ticket({ status: 'review', ticketType: 'research' })).actionKind, 'research');
  // 实施票的 review 语义不变。
  assert.equal(buildActionPrompt(ticket({ status: 'review', ticketType: 'task' })).actionKind, 'review');
});

test('a ticket without a recorded Status falls back to diagnose only when its Type says nothing', () => {
  for (const status of ['', undefined, '未记录']) {
    const result = buildActionPrompt(ticket({ status, ticketType: 'task' }));
    assert.equal(result.actionKind, 'diagnose', `status=${String(status)}`);
    assert.ok(result.text.startsWith('/triage'));
  }
});

test('a decision ticket that never recorded a Status still gets its own type action', () => {
  for (const [ticketType, kind] of [['grilling', 'grill'], ['research', 'research'], ['prototype', 'prototype']]) {
    const result = buildActionPrompt(ticket({ status: '未记录', ticketType, labels: [] }));
    assert.equal(result.actionKind, kind, ticketType);
    assertFullyExpanded(result.text);
  }
});

test('a task ticket in open or in-progress goes directly to implement, never wayfinder', () => {
  for (const status of ['open', 'in-progress', 'ready-for-agent']) {
    for (const labels of [[], ['wayfinder:task'], ['wayfinder:task', 'enhancement']]) {
      const result = buildActionPrompt(ticket({ status, ticketType: 'task', labels }));
      assert.equal(result.actionKind, 'implement', `${status} ${labels.join(',')}`);
      assert.equal(result.label, '实施');
      assert.equal(result.command, '/implement', `${status} ${labels.join(',')}`);
      assertFullyExpanded(result.text);
    }
  }
  assert.equal(buildActionPrompt(ticket({ status: 'needs-triage', ticketType: 'task', labels: [] })).actionKind, 'diagnose');
});

test('ready-for-agent and open both implement a map-derived task ticket without wayfinder', () => {
  for (const status of ['ready-for-agent', 'open']) {
    const result = buildActionPrompt(ticket({
      status,
      labels: ['wayfinder:task', status === 'ready-for-agent' ? 'ready-for-agent' : 'enhancement'],
      parentKind: 'map',
      parentId: 'parent:.scratch/demo/map.md',
    }));
    assert.equal(result.actionKind, 'implement', status);
    assert.equal(result.command, '/implement', status);
    assertFullyExpanded(result.text);
  }
});

test('every terminal status ends the ticket and leaves no action', () => {
  for (const status of ['done', 'resolved', 'closed', 'wontfix']) {
    const result = buildActionPrompt(ticket({ status }));
    assert.equal(result.actionKind, null, status);
    assert.equal(result.text, undefined, status);
    assert.match(result.unavailableReason, /完成态|wontfix/, status);
  }
});

test('every ticket action reports the skill command its prompt starts with', () => {
  const cases = [
    [ticket({ status: 'needs-triage' }), '/triage'],
    [ticket({ status: 'needs-info' }), '/triage'],
    [ticket({ status: 'ready-for-human' }), '/triage'],
    [ticket({ status: 'open', category: 'bug' }), '/implement'],
    [ticket({ status: 'ready-for-agent' }), '/implement'],
    [ticket({ status: 'open', ticketType: 'grilling', labels: [] }), '/grilling'],
    [ticket({ status: 'open', ticketType: 'research', labels: [] }), '/research'],
    [ticket({ status: 'open', ticketType: 'prototype', labels: [] }), '/prototype'],
    [ticket({ status: 'open', labels: ['wayfinder:task'] }), '/implement'],
    [ticket({ status: 'in-progress', ticketType: 'task', labels: [] }), '/implement'],
    [ticket({ status: 'review' }), '/code-review'],
    [ticket({ status: 'waiting-on-review', ticketType: 'task', labels: [] }), '/ask-matt'],
  ];
  for (const [item, command] of cases) {
    const result = buildActionPrompt(item);
    assert.equal(result.command, command, `${result.actionKind} 的命令`);
    assert.equal(result.text.split('\n', 1)[0].trim(), command, '命令就是提示词首行');
  }
});

test('container actions report their command', () => {
  assert.equal(buildActionPrompt(parent()).command, '/implement-spec');
  assert.equal(buildActionPrompt(parent({ kind: 'map', progress: { done: 1, total: 2, percent: 50 } })).command, '/wayfinder');
  assert.equal(buildSpecSupplementPrompt(parent()).command, '/grill-with-docs');
});

test('a prompt whose first line is not a command never becomes an executable card action', () => {
  const configuration = {
    ...defaultPromptConfiguration,
    overrides: {
      ...defaultPromptConfiguration.overrides,
      checkup: '告一段落。没有任何命令开头。',
      'tpl.implement': '没有斜杠命令的实施提示词\n{url}',
      specExecute: '没有斜杠命令的规格执行\n{url}\n{closed}/{total}',
    },
  };
  for (const result of [
    buildShortcutPrompt('checkup', {}, configuration),
    buildActionPrompt(ticket(), configuration),
    buildActionPrompt(parent(), configuration),
  ]) {
    assert.equal(result.actionKind, null);
    assert.equal(result.command, null);
    assert.equal(result.text, undefined);
    assert.match(result.unavailableReason, /命令/);
  }
});

test('suggestion review copies a read-only workspace discussion or the edited prompt', () => {
  const review = buildShortcutPrompt('suggestionReview');
  assert.equal(review.label, '建议盘点');
  assert.equal(review.command, '/grill-me');
  assertFullyExpanded(review.text);
  for (const rule of [/不跟随面板筛选/, /已关闭/, /失败项/, /不得声称全量/, /全部出处/, /只问一次/, /暂缓.*条件满足/, /已转票、已实现、已放弃、已合并/, /每轮.*等待/, /不建票、不写回/, /issue_list/]) {
    assert.match(review.text, rule);
  }
  assert.match(review.text, /不加 feature、kind.*不以关键词排除/);
  assert.match(review.text, /issue_list.*compact: true.*pageSize.*nextCursor.*cursor.*totals.*scanComplete.*errors/);
  assert.match(review.text, /issue_get_many.*items.*index.*nextIndex.*nextCursor.*cursor.*issue_get_many.*markdown/);
  assert.match(review.text, /缺少批读.*issue_get 逐项.*旧版 issue_list.*无法核实/);
  assert.match(review.text, /digest.*丢弃.*片段.*从头/s);
  assert.match(review.text, /复列.*新增.*修改.*删除.*补读/s);
  assert.match(review.text, /枚举完整性.*读取完整性.*期间变化/);
  assert.match(review.text, /明确确认.*组合.*去向.*写回范围/);
  assert.match(review.text, /issue_get.*核实目标.*未落实.*不得写回/s);
  assert.match(review.text, /所有获准来源.*状态、日期、依据和去向.*原票状态.*不重开/s);
  assert.match(review.text, /暂缓.*重提条件.*已转票.*已合并.*目标链接/);
  const custom = '/grill-me\n自定义盘点';
  assert.equal(buildShortcutPrompt('suggestionReview', {}, {
    ...defaultPromptConfiguration, overrides: { suggestionReview: custom },
  }).text, custom);
});

test('suggestion review checks all todos and verifies the chosen target before syncing sources', () => {
  const { text } = buildShortcutPrompt('suggestionReview');
  assert.match(text, /todo_list.*status: all.*nextCursor.*scanComplete.*同一版本.*重新扫描/);
  assert.match(text, /按需.*todo_get.*备注和引用.*重复.*相关想法.*关联票据.*不逐条要求决策/);
  assert.match(text, /已转待办.*跳过/);
  assert.match(text, /写入待办清单.*由我决定复用、补充或新增.*共用同一 ID/);
  assert.match(text, /简洁标题.*必要备注.*来源票路径.*建议编号.*不.*承接引用/);
  assert.match(text, /todo_create.*todo_patch.*todo_get 独立读回.*核实目标后.*逐张.*issue_get.*issue_patch.*issue_get/s);
  assert.match(text, /已转待办.*待办 ID.*标题.*清单路径.*原票状态/);
  assert.match(text, /部分失败.*已核实.*只补.*确定未写.*授权.*证据不足.*暂停/);
});

function ticketPromptCases() {
  return [
    ['needs-triage', ['bug']], ['ready-for-human', []], ['needs-info', []], ['open', ['bug']],
    ['open', ['wayfinder:task']], ['ready-for-agent', []], ['review', []], ['open', []],
  ];
}

test('manual reply shortcuts copy expanded text without a slash command', () => {
  for (const [kind, label] of [
    ['plainReply', '大白话解释'],
    ['explainAndRecord', '大白话解释并记录到票面'],
    ['recordReplies', '记录对话到票面'],
  ]) {
    const action = buildShortcutPrompt(kind);
    assert.equal(action.label, label);
    assert.equal(action.command, null);
    assert.equal(action.unavailableReason, null);
    assertFullyExpanded(action.text);
  }
});

test('command-based prompts start with the command its card shows', () => {
  for (const [status, labels] of ticketPromptCases()) {
    const result = buildActionPrompt(ticket({ status, labels }));
    assert.equal(result.command, result.text.split('\n', 1)[0].trim(), `${status} ${labels.join(',')}`);
  }
  for (const kind of ['handoff1', 'handoff2', 'fixate', 'suggestionReview', 'checkup']) {
    const result = buildShortcutPrompt(kind, { timestamp: '20260101-000000-000', path: '.scratch/handoff/x.md' });
    // 交接提示词首行带时间戳等参数，卡片上只显示命令本身。
    assert.ok(result.command.startsWith('/') && result.text.startsWith(result.command.split(' ')[0]), kind);
  }
});

for (const [name, overrides, reason] of [
  ['unconfirmed type', { ticketType: null, recognition: '部分识别' }, /类型/],
  ['format conflict', { recognition: '格式冲突' }, /格式冲突/],
  ['unread status', { status: '未读取' }, /读取/],
  ['EACCES', { readError: 'EACCES' }, /读取/],
]) {
  test(`ticket has no action: ${name}`, () => {
    const result = buildActionPrompt(ticket(overrides));
    assert.equal(result.actionKind, null);
    assert.match(result.unavailableReason, reason);
  });
}

test('a partially recognised ticket whose Status is merely missing still gets an action', () => {
  const result = buildActionPrompt(ticket({
    status: '未记录',
    ticketType: 'task',
    recognition: '部分识别',
    ownershipConfirmed: true,
    findings: ['未记录可识别的 Status。'],
  }));
  assert.equal(result.actionKind, 'diagnose');
});

// 归属未确认的票不能按状态分流：状态是 ready-for-agent 也不该直接 /implement，
// 而是先分诊，把 Type 与归属补齐。
test('a ticket whose ownership is unconfirmed is triaged instead of following its status', () => {
  const cases = [
    { status: 'ready-for-agent', ticketType: 'task' },
    { status: 'open', ticketType: 'task' },
    { status: 'ready-for-agent', ticketType: null },
    { status: 'needs-info', ticketType: 'research' },
    { status: '未记录', ticketType: null },
  ];
  for (const overrides of cases) {
    const item = ticket({
      ...overrides,
      ownershipConfirmed: false,
      parentKind: null,
      parentId: 'virtual:demo',
      recognition: '部分识别',
    });
    const result = buildActionPrompt(item);
    assert.equal(result.actionKind, 'triage', JSON.stringify(overrides));
    assert.equal(result.command, '/triage');
    assertFullyExpanded(result.text);
  }
});

test('the unconfirmed-ownership triage prompt asks for the Type and the spec or map home', () => {
  const item = ticket({
    status: 'ready-for-agent',
    ownershipConfirmed: false,
    parentKind: null,
    parentId: 'virtual:demo',
    recognition: '部分识别',
    findings: ['缺少可识别的 Type，无法确定归属父对象。'],
  });
  const result = buildActionPrompt(item);
  assert.equal(result.actionKind, 'triage');
  assert.equal(result.text.split('\n')[1], '.scratch/demo/issues/20-example.md');
  assert.match(result.text, /Type/);
  for (const type of ['task', 'research', 'prototype', 'grilling']) {
    assert.ok(result.text.includes(type), `missing Type option ${type}`);
  }
  assert.match(result.text, /spec\.md/);
  assert.match(result.text, /map\.md/);
  // 已确认的线索要写进提示词，免得代理从头再查一遍。
  assert.match(result.text, /缺少可识别的 Type，无法确定归属父对象。/);
  // 分诊结论要靠工具写回：带上 type 参数，并核对写回后的归属。
  assert.match(result.text, /issue_patch[^\n]*`type`/);
  assert.match(result.text, /ownership/);
  assert.doesNotMatch(result.text, /（解析器没有给出额外线索）/);
});

test('a triaged ticket without parser findings says so instead of leaving a blank', () => {
  const result = buildActionPrompt(ticket({
    ownershipConfirmed: false,
    parentKind: null,
    parentId: 'virtual:demo',
    findings: [],
  }));
  assert.equal(result.actionKind, 'triage');
  assert.match(result.text, /（解析器没有给出额外线索）/);
});

test('triage stays actionable when only the ownership is missing but the Type is known', () => {
  const result = buildActionPrompt(ticket({
    status: 'ready-for-agent',
    ticketType: 'grilling',
    ownershipConfirmed: false,
    parentKind: null,
    parentId: 'virtual:demo',
    recognition: '部分识别',
  }));
  assert.equal(result.actionKind, 'triage');
  assert.equal(result.label, '分诊');
});

test('a confirmed-ownership ticket keeps its status ladder', () => {
  assert.equal(buildActionPrompt(ticket({ status: 'needs-triage' })).actionKind, 'diagnose');
  assert.equal(buildActionPrompt(ticket({ status: 'ready-for-human' })).actionKind, 'takeover');
  assert.equal(buildActionPrompt(ticket({ status: 'needs-info' })).actionKind, 'supplement');
});

test('a format-conflict ticket still refuses an action rather than offering triage', () => {
  const result = buildActionPrompt(ticket({ recognition: '格式冲突', ownershipConfirmed: false, parentKind: null }));
  assert.equal(result.actionKind, null);
  assert.match(result.unavailableReason, /格式冲突/);
});

test('spec containers pick split, execute or complete from their own child progress', () => {
  const empty = buildActionPrompt(parent({ progress: { done: 0, total: 0, percent: 0 }, childIds: [] }));
  assert.equal(empty.actionKind, 'specSplit');
  assertFullyExpanded(empty.text);

  const running = buildActionPrompt(parent());
  assert.equal(running.actionKind, 'specExecute');
  assert.ok(running.text.startsWith('/implement-spec'));

  const done = buildActionPrompt(parent({ progress: { done: 2, total: 2, percent: 100 } }));
  assert.equal(done.actionKind, 'complete');
  assert.equal(done.label, '收口');
  assert.equal(done.command, null);
  assert.equal(done.text.startsWith('/'), false);
  assert.ok(done.text.includes('2/2'));
  assertFullyExpanded(done.text);
});

test('split prompts reconcile all existing tickets before planning incremental work', () => {
  for (const done of [0, 1]) {
    const spec = parent({ progress: { done, total: 1, percent: done * 100 } });
    const { text } = buildSpecSplitPrompt(spec, defaultPromptConfiguration, 'D:\\work\\demo');
    assert.deepEqual(text.split('\n').slice(0, 2), ['/to-tickets', 'D:/work/demo/.scratch/demo/spec.md']);
    assert.match(text, /所有实施票.*已结束/);
    assert.match(text, /工作范围和验收条件/);
    assert.match(text, /部分覆盖只补差额.*原票号/);
    assert.match(text, /无法完整读取.*取消.*先向用户确认/);
    assert.match(text, /现有实施票已覆盖规格，无需新增.*不创建票.*不.*拆票记录/);
    assert.match(text, /本次新增.*编号.*累计实施票数/);
    assertFullyExpanded(text);
  }
});

test('a ticket in review is routed to code-review, not the wayfinder fallback', () => {
  for (const overrides of [
    { status: 'review', ticketType: 'task', labels: ['enhancement'], category: 'enhancement' },
    { status: 'review', ticketType: 'task', labels: ['bug'], category: 'bug' },
  ]) {
    const result = buildActionPrompt(ticket(overrides));
    assert.equal(result.actionKind, 'review');
    assert.equal(result.label, '评审');
    assert.equal(result.command, '/code-review');
    assert.ok(result.text.startsWith('/code-review\n'));
    assert.match(result.text, /固定点/);
    assertFullyExpanded(result.text);
  }
});

test('unmatched statuses fall through to the ask-matt router in one pass', () => {
  for (const status of ['waiting-on-review', 'blocked-external']) {
    const result = buildActionPrompt(ticket({ status, ticketType: 'task', labels: [] }));
    assert.equal(result.actionKind, 'route');
    assert.equal(result.label, '路由');
    assert.equal(result.command, '/ask-matt');
    assert.ok(result.text.startsWith('/ask-matt\n'));
    assert.match(result.text, /SKILL\.md/);
    assert.match(result.text, /不要从 \/grill-with-docs 重新访谈起头/);
    assert.match(result.text, /判定后立即加载选中的技能/);
    assert.match(result.text, /不要用首行的 ask-matt/);
    assertFullyExpanded(result.text);
  }
});

test('unsplit specs offer a direct implement action reusing tpl.implement', () => {
  const unsplit = parent({ progress: { done: 0, total: 0, percent: 0 }, childIds: [] });
  const direct = buildSpecImplementPrompt(unsplit, defaultPromptConfiguration, 'D:\\work\\demo');
  assert.equal(direct.actionKind, 'specImplement');
  assert.equal(direct.label, '实施');
  assert.equal(direct.command, '/implement');
  assert.deepEqual(direct.text.split('\n').slice(0, 2), [
    '/implement',
    'D:/work/demo/.scratch/demo/spec.md',
  ]);
  assertFullyExpanded(direct.text);

  // 相对路径回退与用户覆盖 tpl.implement 同步生效。
  assert.equal(buildSpecImplementPrompt(unsplit).text.split('\n')[1], '.scratch/demo/spec.md');
  const customized = {
    ...defaultPromptConfiguration,
    overrides: {
      ...defaultPromptConfiguration.overrides,
      'tpl.implement': '/custom-implement\n{url}',
    },
  };
  assert.equal(buildSpecImplementPrompt(unsplit, customized).command, '/custom-implement');

  // 已拆票 / 终态 / wontfix / 不可读 / 格式冲突 / 子票未知 / 非规格 / 虚拟对象均不提供该动作。
  const refused = [
    [parent({ progress: { done: 0, total: 2, percent: 0 } }), /已拆出子票/],
    [parent({ status: 'done', progress: { done: 0, total: 0, percent: 0 }, childIds: [] }), /完成态/],
    [parent({ status: 'wontfix', progress: { done: 0, total: 0, percent: 0 }, childIds: [] }), /wontfix/],
    [parent({ status: '未读取', progress: { done: 0, total: 0, percent: 0 }, childIds: [] }), /无法读取/],
    [parent({ recognition: '格式冲突', progress: { done: 0, total: 0, percent: 0 }, childIds: [] }), /格式冲突/],
    [parent({ childrenKnown: false, progress: null, childIds: [] }), /子票/],
    [parent({ kind: 'map', progress: { done: 0, total: 0, percent: 0 }, childIds: [] }), /只对已确认的规格可用/],
    [parent({ virtual: true, progress: { done: 0, total: 0, percent: 0 }, childIds: [] }), /只对已确认的规格可用/],
    [ticket(), /只对已确认的规格可用/],
  ];
  for (const [item, reason] of refused) {
    const result = buildSpecImplementPrompt(item);
    assert.equal(result.actionKind, null);
    assert.match(result.unavailableReason, reason);
  }
});

test('spec cards get a second supplement-and-split action alongside the progress action', () => {
  for (const progress of [
    { done: 0, total: 0, percent: 0 },
    { done: 1, total: 3, percent: 33 },
    { done: 3, total: 3, percent: 100 },
  ]) {
    const item = parent({ progress });
    const main = buildActionPrompt(item);
    assert.ok(['specSplit', 'specExecute', 'complete'].includes(main.actionKind));
    const supplement = buildSpecSupplementPrompt(item);
    assert.equal(supplement.actionKind, 'specSupplement');
    assert.equal(supplement.label, '补充规格并建票');
    assert.equal(supplement.command, '/grill-with-docs');
    assert.ok(supplement.text.startsWith('/grill-with-docs\n'));
    assert.ok(supplement.text.includes(`${progress.done}/${progress.total}`));
    assert.match(supplement.text, /不要重复创建已有实施票/);
    assert.match(supplement.text, /已有票不要重切、不要重编号/);
    assertFullyExpanded(supplement.text);
  }
});

test('the supplement action carries an absolute spec path but refuses unconfirmed objects', () => {
  const rooted = buildSpecSupplementPrompt(parent(), defaultPromptConfiguration, 'D:\\work\\demo');
  assert.match(rooted.text, /D:\/work\/demo\/\.scratch\/demo\/spec\.md/);
  assert.equal(buildSpecSupplementPrompt(ticket()).actionKind, null);
  assert.equal(buildSpecSupplementPrompt(parent({ virtual: true })).actionKind, null);
  const unknown = buildSpecSupplementPrompt(parent({ childrenKnown: false }));
  assert.equal(unknown.actionKind, null);
  assert.match(unknown.unavailableReason, /子票/);
  const conflicted = buildSpecSupplementPrompt(parent({ recognition: '格式冲突' }));
  assert.equal(conflicted.actionKind, null);
  assert.match(conflicted.unavailableReason, /格式冲突/);
});

test('a spec carrying ready-for-agent is never given the ticket implement action', () => {
  for (const progress of [{ done: 0, total: 0, percent: 0 }, { done: 0, total: 3, percent: 0 }]) {
    const result = buildActionPrompt(parent({ status: 'ready-for-agent', progress }));
    assert.ok(['specSplit', 'specExecute'].includes(result.actionKind), `total=${progress.total}`);
  }
});

test('map containers pick execute or complete from their own child progress', () => {
  const mapPath = '.scratch/demo/map.md';
  const running = buildActionPrompt(parent({
    kind: 'map',
    relativePath: mapPath,
    typeLabel: '探索地图',
    progress: { done: 3, total: 5, percent: 60 },
  }));
  assert.equal(running.actionKind, 'mapExecute');
  assert.equal(running.label, '推进/补充');
  assert.deepEqual(running.text.split('\n').slice(0, 2), ['/wayfinder', mapPath]);
  assertFullyExpanded(running.text);

  const done = buildActionPrompt(parent({ kind: 'map', typeLabel: '探索地图', progress: { done: 5, total: 5, percent: 100 } }));
  assert.equal(done.actionKind, 'complete');
  assert.equal(done.label, '收口');
  assert.equal(done.command, null);
  assert.equal(done.text.startsWith('/'), false);
  assert.ok(done.text.includes('5/5'));
  assertFullyExpanded(done.text);
});

test('parent closeout action works without a slash command at any progress for open spec or map', () => {
  for (const [kind, relativePath, typeLabel] of [
    ['spec', '.scratch/demo/spec.md', '规格'],
    ['map', '.scratch/demo/map.md', '探索地图'],
  ]) {
    for (const progress of [
      { done: 0, total: 0, percent: 0 },
      { done: 1, total: 3, percent: 33 },
      { done: 3, total: 3, percent: 100 },
    ]) {
      const item = parent({ kind, relativePath, typeLabel, status: 'needs-triage', progress });
      const closeout = buildParentClosePrompt(item, defaultPromptConfiguration, 'D:\\work\\demo');
      assert.equal(closeout.actionKind, 'complete');
      assert.equal(closeout.label, '收口');
      assert.equal(closeout.command, null);
      assert.equal(closeout.text.startsWith('/'), false);
      assert.ok(closeout.text.includes(`D:/work/demo/${relativePath}`));
      assert.ok(closeout.text.includes(`${progress.done}/${progress.total}`));
      assert.match(closeout.text, /中途终止/);
      assert.match(closeout.text, /收口\/终止说明/);
      assert.match(closeout.text, /仅正常完成规格收口[\s\S]*\/code-review[\s\S]*两个全新独立上下文并行审查同一范围/);
      assert.match(closeout.text, /跨票接口、数据结构、状态流转、端到端行为与回归/);
      assert.match(closeout.text, /暂停规格和地图关闭/);
      assert.match(closeout.text, /来源地图.*其他交棒规格.*明确终止/);
      assert.match(closeout.text, /中途终止规格.*不得自动关闭地图.*继续探索.*重新转规格.*一并终止/);
      assertFullyExpanded(closeout.text);
    }
  }
});

test('parent closeout refuses tickets, virtual parents, unknown children and format conflicts', () => {
  assert.equal(buildParentClosePrompt(ticket()).actionKind, null);
  assert.equal(buildParentClosePrompt(parent({ virtual: true })).actionKind, null);
  const unknown = buildParentClosePrompt(parent({ childrenKnown: false }));
  assert.equal(unknown.actionKind, null);
  assert.match(unknown.unavailableReason, /子票/);
  const conflicted = buildParentClosePrompt(parent({ recognition: '格式冲突' }));
  assert.equal(conflicted.actionKind, null);
  assert.match(conflicted.unavailableReason, /格式冲突/);
});

test('map advance action keeps /wayfinder available at 100% and after completion, except wontfix', () => {
  for (const status of ['open', 'needs-triage', 'done', 'resolved', 'closed']) {
    const mapItem = parent({
      kind: 'map',
      relativePath: '.scratch/demo/map.md',
      typeLabel: '探索地图',
      status,
      progress: { done: 5, total: 5, percent: 100 },
    });
    const advance = buildMapAdvancePrompt(mapItem, defaultPromptConfiguration, 'D:\\work\\demo');
    assert.equal(advance.actionKind, 'mapExecute', status);
    assert.equal(advance.label, '推进/补充', status);
    assert.equal(advance.command, '/wayfinder', status);
    assert.ok(advance.text.startsWith('/wayfinder\nD:/work/demo/.scratch/demo/map.md'));
    assert.match(advance.text, /补充需求/);
    assertFullyExpanded(advance.text);
  }

  const wontfix = buildMapAdvancePrompt(parent({ kind: 'map', status: 'wontfix' }));
  assert.equal(wontfix.actionKind, null);
  assert.match(wontfix.unavailableReason, /wontfix/);

  assert.equal(buildMapAdvancePrompt(parent({ kind: 'spec' })).actionKind, null);
  assert.equal(buildMapAdvancePrompt(ticket()).actionKind, null);
  assert.equal(buildMapAdvancePrompt(parent({ kind: 'map', virtual: true })).actionKind, null);
  assert.equal(buildMapAdvancePrompt(parent({ kind: 'map', childrenKnown: false })).actionKind, null);
  assert.equal(buildMapAdvancePrompt(parent({ kind: 'map', recognition: '格式冲突' })).actionKind, null);
});

function exploreMap(overrides = {}) {
  return parent({
    kind: 'map',
    relativePath: '.scratch/demo/map.md',
    typeLabel: '探索地图',
    title: '示例探索地图',
    ...overrides,
  });
}

test('map to-spec action is available for every non-wontfix map regardless of status or progress', () => {
  for (const status of ['open', 'closed', 'done', 'resolved', 'needs-triage', undefined, '未记录']) {
    for (const progress of [
      { done: 0, total: 0, percent: 0 },
      { done: 1, total: 3, percent: 33 },
      { done: 3, total: 3, percent: 100 },
      null,
    ]) {
      for (const childrenKnown of [true, false]) {
        const result = buildMapToSpecPrompt(exploreMap({ status, progress, childrenKnown }));
        assert.equal(result.actionKind, 'mapToSpec', `${status} ${JSON.stringify(progress)}`);
        assert.equal(result.label, '转规格');
        assert.equal(result.command, '/to-spec');
        assert.equal(result.unavailableReason, null);
        assert.ok(result.text.startsWith('/to-spec\n.scratch/demo/map.md\n'), `${status}`);
        assertFullyExpanded(result.text);
        assert.match(result.text, /issue_create/);
        assert.match(result.text, /## 交棒记录/);
        assert.match(result.text, /规格正文.*来源地图.*map\.md/);
        assert.match(result.text, /读回.*规格.*地图.*部分失败/);
      }
    }
  }
});

test('map to-spec renders only {url}, follows root and override rules, and keeps old action gates', () => {
  const mapItem = exploreMap();
  const root = 'D:\\work\\demo\\';
  const absolute = buildMapToSpecPrompt(mapItem, defaultPromptConfiguration, root);
  assert.deepEqual(absolute.text.split('\n').slice(0, 2), [
    '/to-spec',
    'D:/work/demo/.scratch/demo/map.md',
  ]);
  assertFullyExpanded(absolute.text);
  assert.ok(buildMapToSpecPrompt(mapItem).text.split('\n')[1] === '.scratch/demo/map.md');

  const configuration = {
    ...defaultPromptConfiguration,
    overrides: {
      ...defaultPromptConfiguration.overrides,
      mapToSpec: '/custom-to-spec\n{url}\n{{shared:firstPrinciples}}',
      'shared.firstPrinciples': '自定义转规格原则。',
    },
  };
  const overridden = buildMapToSpecPrompt(mapItem, configuration, root);
  assert.equal(overridden.actionKind, 'mapToSpec');
  assert.equal(overridden.label, '转规格');
  assert.equal(overridden.command, '/custom-to-spec');
  assert.match(overridden.text, /^\/custom-to-spec\nD:\/work\/demo\/\.scratch\/demo\/map\.md\n/);
  assert.match(overridden.text, /自定义转规格原则。/);
  assertFullyExpanded(overridden.text);

  const nonCommand = {
    ...defaultPromptConfiguration,
    overrides: {
      ...defaultPromptConfiguration.overrides,
      mapToSpec: '请把这张地图转成规格\n{url}',
    },
  };
  const refused = buildMapToSpecPrompt(mapItem, nonCommand);
  assert.equal(refused.actionKind, null);
  assert.equal(refused.command, null);
  assert.equal(refused.text, undefined);
  assert.match(refused.unavailableReason, /没有以命令开头/);

  const unsupportedPlaceholder = {
    ...defaultPromptConfiguration,
    overrides: {
      ...defaultPromptConfiguration.overrides,
      mapToSpec: '/to-spec\n{url}\n{total}',
    },
  };
  assert.throws(() => buildMapToSpecPrompt(mapItem, unsupportedPlaceholder), /提示词缺少必需参数：total/);

  // 转规格是独立入口，不放宽旧构建器的完成态与 wontfix 拦截。
  assert.equal(buildActionPrompt(exploreMap({ status: 'done' })).actionKind, null);
  assert.equal(buildParentClosePrompt(exploreMap({ status: 'closed' })).actionKind, null);
  assert.equal(buildMapAdvancePrompt(exploreMap({ status: 'wontfix' })).actionKind, null);
});

test('map to-spec refuses unsafe objects but allows partial recognition', () => {
  const refused = [
    [exploreMap({ status: 'wontfix' }), /wontfix/],
    [exploreMap({ status: '未读取' }), /无法读取/],
    [exploreMap({ readError: 'EACCES' }), /无法读取/],
    [exploreMap({ recognition: '格式冲突' }), /格式冲突/],
    [exploreMap({ virtual: true }), /只对已确认的探索地图可用/],
    [parent({ kind: 'spec' }), /只对已确认的探索地图可用/],
    [ticket(), /只对已确认的探索地图可用/],
  ];
  for (const [item, reason] of refused) {
    const result = buildMapToSpecPrompt(item);
    assert.equal(result.actionKind, null);
    assert.equal(result.label, null);
    assert.equal(result.command, null);
    assert.equal(result.text, undefined);
    assert.match(result.unavailableReason, reason);
  }
  assert.throws(() => buildMapToSpecPrompt(null), TypeError);

  const partial = buildMapToSpecPrompt(exploreMap({
    recognition: '部分识别',
    findings: ['某个非关键字段未能解析'],
    progress: null,
    childrenKnown: false,
  }));
  assert.equal(partial.actionKind, 'mapToSpec');
  assert.equal(partial.label, '转规格');
  assert.equal(partial.command, '/to-spec');
  assert.match(partial.text, /^\/to-spec\n/);
});

test('a finished spec or map offers no primary or closeout action but keeps the spec supplement entry', () => {
  for (const kind of ['spec', 'map']) {
    for (const status of ['done', 'resolved', 'closed', 'wontfix']) {
      const target = parent({ kind, status, progress: { done: 2, total: 2, percent: 100 } });
      const result = buildActionPrompt(target);
      assert.equal(result.actionKind, null, `${kind} ${status}`);
      assert.equal(result.text, undefined, `${kind} ${status}`);
      assert.match(result.unavailableReason, kind === 'spec' ? /这张规格/ : /这张探索地图/, `${kind} ${status}`);
      const closeout = buildParentClosePrompt(target);
      assert.equal(closeout.actionKind, null, `closeout ${kind} ${status}`);
      assert.equal(closeout.text, undefined, `closeout ${kind} ${status}`);
    }
  }
  // 「补充规格并建票」是终态拦截的显式例外：规格收口后要调整或扩展，仍从这张卡片进。
  const supplement = buildSpecSupplementPrompt(parent({ status: 'done', progress: { done: 2, total: 2, percent: 100 } }));
  assert.equal(supplement.actionKind, 'specSupplement');
});

test('a container whose child set is unknown has no action', () => {
  for (const overrides of [{ progress: null }, { childrenKnown: false }]) {
    const result = buildActionPrompt(parent(overrides));
    assert.equal(result.actionKind, null);
    assert.match(result.unavailableReason, /子票/);
  }
});

test('an empty map gets the inspect action instead of a raw placeholder error', () => {
  const result = buildActionPrompt(parent({
    kind: 'map',
    typeLabel: '探索地图',
    relativePath: '.scratch/demo/map.md',
    progress: { done: 0, total: 0, percent: 0 },
    childIds: [],
  }));
  assert.equal(result.actionKind, 'mapInspect');
  assert.ok(result.text.includes('.scratch/demo/map.md'));
  assert.ok(result.text.includes('demo'), 'the container number comes from the feature directory');
  assert.match(result.text, /Type: task.*map\.md.*spec\.md.*wayfinder:task/);
  assert.match(result.text, /读回票据.*归属.*数量.*状态.*Blocked by/);
  assert.doesNotMatch(result.text, /面板计数|确认面板|详情页|不再为 0\/0/);
  assertFullyExpanded(result.text);
});

test('every container action resolves to fully expanded text', () => {
  const containers = [
    { kind: 'spec', progress: { done: 0, total: 0, percent: 0 } },
    { kind: 'spec', progress: { done: 1, total: 3, percent: 33 } },
    { kind: 'spec', progress: { done: 3, total: 3, percent: 100 } },
    { kind: 'map', progress: { done: 0, total: 0, percent: 0 } },
    { kind: 'map', progress: { done: 1, total: 3, percent: 33 } },
    { kind: 'map', progress: { done: 3, total: 3, percent: 100 } },
  ];
  for (const overrides of containers) {
    const result = buildActionPrompt(parent(overrides));
    assert.ok(result.text, `${overrides.kind} ${JSON.stringify(overrides.progress)}`);
    assertFullyExpanded(result.text);
  }
});

test('the synthetic unknown parent has no action', () => {
  const result = buildActionPrompt(parent({ kind: 'virtual-parent', virtual: true, progress: null }));
  assert.equal(result.actionKind, null);
  assert.match(result.unavailableReason, /合成/);
});

test('every ticket action kind produces text without leftover placeholders or shared markers', () => {
  for (const [status, labels] of ticketPromptCases()) {
    const result = buildActionPrompt(ticket({ status, labels }));
    const sample = `status=${status} labels=${labels.join(',')}`;
    assert.ok(result.text, sample);
    assertFullyExpanded(result.text, sample);
  }
});

test('shortcut actions that solve their placeholders are copyable', () => {
  const fixate = buildShortcutPrompt('fixate');
  assert.equal(fixate.label, '沉淀');
  assertFullyExpanded(fixate.text);

  const checkup = buildShortcutPrompt('checkup');
  assert.equal(checkup.label, '体检');
  assert.match(checkup.text, /游离的开放票/);
  assert.match(checkup.text, /issue_list/);
  assertFullyExpanded(checkup.text);

  const handoff1 = buildShortcutPrompt('handoff1', { timestamp: '20260101-000000-000' });
  assert.equal(handoff1.label, '交接（写交接文档）');
  assert.ok(handoff1.text.includes('20260101-000000-000'));
  assertFullyExpanded(handoff1.text);
});

test('handoff without a resolvable document path is unavailable, not guessed', () => {
  for (const result of [buildShortcutPrompt('handoff1'), buildShortcutPrompt('handoff2')]) {
    assert.equal(result.text, undefined);
    assert.match(result.unavailableReason, /交接文档/);
  }
});

test('the combined handoff shortcut writes a document when none exists, and reads it when it does', () => {
  const documentPath = path.join('E:', 'demo', '.scratch', 'handoff', '20260607-080910-011-demo.md');
  const writing = buildShortcutPrompt('handoff', { timestamp: '20260607-080910-011' });
  assert.equal(writing.actionKind, 'handoff1');
  assert.ok(writing.text.includes('20260607-080910-011'));
  assertFullyExpanded(writing.text);

  const reading = buildShortcutPrompt('handoff', { path: documentPath });
  assert.equal(reading.actionKind, 'handoff2');
  assert.ok(reading.text.includes(documentPath));
  assertFullyExpanded(reading.text);

  const generated = buildShortcutPrompt('handoff');
  assert.equal(generated.actionKind, 'handoff1');
  assert.match(generated.text, /\d{8}-\d{6}-\d{3}/);
});

test('handoff actions stay copyable once their parameter is known', () => {
  const stamp = handoffTimestamp(new Date(2026, 5, 7, 8, 9, 10, 11));
  assert.equal(stamp, '20260607-080910-011');
  const first = buildShortcutPrompt('handoff1', { timestamp: stamp });
  assert.ok(first.text.includes(stamp));
  assertFullyExpanded(first.text);

  const documentPath = path.join('E:', 'demo', '.scratch', 'handoff', `${stamp}-demo.md`);
  const second = buildShortcutPrompt('handoff2', { path: documentPath });
  assert.ok(second.text.includes(documentPath));
  assertFullyExpanded(second.text);
});

test('handoff timestamps keep the reference sorting format', () => {
  const stamp = handoffTimestamp(new Date(2026, 0, 2, 3, 4, 5, 6));
  assert.equal(stamp, '20260102-030405-006');
});

async function createWorkspace(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'matt-actions-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function postPanel(panel, endpoint, body = {}) {
  const origin = new URL(panel.url).origin;
  return fetch(`${origin}${endpoint}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('the handoff endpoint reports the newest handoff document of the selected root', async (t) => {
  const root = await createWorkspace(t);
  await mkdir(path.join(root, '.scratch', 'demo', 'issues'), { recursive: true });
  await writeFile(path.join(root, '.scratch', 'demo', 'spec.md'), '# Spec\n');
  await mkdir(path.join(root, '.scratch', 'handoff'), { recursive: true });
  await writeFile(path.join(root, '.scratch', 'handoff', '20260101-000000-000-old.md'), '# Old\n');
  await writeFile(path.join(root, '.scratch', 'handoff', '20260607-080910-011-new.md'), '# New\n');
  await writeFile(path.join(root, '.scratch', 'handoff', 'notes.txt'), 'not a doc\n');
  await writeFile(path.join(root, '.scratch', 'handoff', 'zzz-notes.md'), 'not a handoff name\n');

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await postPanel(panel, '/api/select-root', { root });
  const response = await postPanel(panel, '/api/handoff');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.file, '20260607-080910-011-new.md');
  assert.ok(body.path.endsWith(path.join('.scratch', 'handoff', '20260607-080910-011-new.md')));
});

test('the handoff endpoint reports no document instead of inventing a path', async (t) => {
  const root = await createWorkspace(t);
  await mkdir(path.join(root, '.scratch', 'demo'), { recursive: true });
  await writeFile(path.join(root, '.scratch', 'demo', 'spec.md'), '# Spec\n');

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await postPanel(panel, '/api/select-root', { root });
  const body = await (await postPanel(panel, '/api/handoff')).json();
  assert.equal(body.file, null);
  assert.equal(body.path, null);
});

test('the handoff endpoint requires a confirmed workspace root', async (t) => {
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  const response = await postPanel(panel, '/api/handoff');
  assert.equal(response.status, 409);
});

test('every object in a real scan resolves to an action or an explained reason', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'demo');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Demo spec\n');
  await writeFile(path.join(feature, 'map.md'), '# Demo map\n');
  await writeFile(path.join(issues, '01-todo.md'), '# Todo\n\nType: task\nStatus: ready-for-agent\n');
  await writeFile(path.join(issues, '02-done.md'), '# Done\n\nType: task\nStatus: done\n');
  await writeFile(path.join(issues, '03-grill.md'), '# Grill\n\nType: grilling\nStatus: open\n');
  await writeFile(path.join(issues, '04-typed.md'), '# No type\n\nStatus: claimed\n');
  // 04 缺 Type 也没有可用的状态线索，按归属兜底：目录里 spec/map 都在，只能落进未知父级。
  await writeFile(path.join(issues, '05-needs-triage.md'), '# Needs triage\n\nStatus: needs-triage\n');

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  const origin = new URL(panel.url).origin;
  const snapshot = await (await fetch(`${origin}/api/select-root`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ root }),
  })).json();

  assert.equal(snapshot.errors.length, 0);
  const byPath = (suffix) => snapshot.tickets.find((item) => item.relativePath.endsWith(suffix));
  assert.equal(buildActionPrompt(byPath('01-todo.md')).actionKind, 'implement');
  assert.equal(buildActionPrompt(byPath('02-done.md')).actionKind, null);
  assert.equal(buildActionPrompt(byPath('03-grill.md')).actionKind, 'grill');
  // 04 缺 Type、状态也不给线索：目录里有 spec 也有 map，归属只能是未知父级。
  // 这种票不能按状态分流，先分诊补齐 Type 与归属。
  assert.equal(byPath('04-typed.md').parentKind, null);
  assert.equal(buildActionPrompt(byPath('04-typed.md')).actionKind, 'triage');

  const spec = snapshot.parents.find((item) => item.kind === 'spec');
  const map = snapshot.parents.find((item) => item.kind === 'map');
  assert.ok(buildActionPrompt(spec).actionKind);
  assert.ok(buildActionPrompt(map).actionKind);
  for (const item of [...snapshot.parents, ...snapshot.tickets]) {
    const result = buildActionPrompt(item);
    assert.ok(result.text || result.unavailableReason, item.relativePath);
    if (result.text) assertFullyExpanded(result.text);
  }
});

test('decision tickets stay on their decision action under needs-triage and needs-info', () => {
  for (const status of ['needs-triage', 'needs-info']) {
    assert.equal(buildActionPrompt(ticket({ status, ticketType: 'grilling' })).actionKind, 'grill');
    assert.equal(buildActionPrompt(ticket({ status, ticketType: 'research' })).actionKind, 'research');
    assert.equal(buildActionPrompt(ticket({ status, ticketType: 'prototype' })).actionKind, 'prototype');
  }
});
