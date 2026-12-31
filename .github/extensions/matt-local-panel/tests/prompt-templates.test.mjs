import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildActionPrompt, buildShortcutPrompt } from '../actions.mjs';
import { buildCopyPrompt, buildForClipboard, buildTemplateDiscussionPrompt, buildTodoDiscussionPrompt } from '../prompts.mjs';
import {
  PROMPT_DEFAULTS_FILENAME,
  listPromptTemplates as getPromptTemplates,
  loadPromptConfiguration,
  previewPromptTemplate as previewWithConfiguration,
  savePromptTemplate,
  validatePromptTemplate as validateWithConfiguration,
} from '../prompt-templates.mjs';
import { createPanelServer } from '../server.mjs';

const extensionDirectory = fileURLToPath(new URL('..', import.meta.url));
const defaultPromptConfiguration = (await loadPromptConfiguration(extensionDirectory)).config;

// 测试数据目录固定在系统临时目录（os.tmpdir() 读取 TEMP）下，
// 套件结束即删除，绝不写进扩展安装目录。
const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-suite-data-'));
after(() => rm(suiteDataDirectory, { recursive: true, force: true }));

function listPromptTemplates(configuration = defaultPromptConfiguration) {
  return getPromptTemplates(configuration);
}

function validatePromptTemplate(id, text, configuration = defaultPromptConfiguration) {
  return validateWithConfiguration(id, text, configuration);
}

function previewPromptTemplate(id, text, configuration = defaultPromptConfiguration) {
  return previewWithConfiguration(id, text, configuration);
}

async function createDirectory(t, includeDefaults = true) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'matt-prompt-templates-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  if (includeDefaults) {
    await copyFile(
      path.join(extensionDirectory, PROMPT_DEFAULTS_FILENAME),
      path.join(directory, PROMPT_DEFAULTS_FILENAME),
    );
  }
  return directory;
}

async function postPanel(panel, endpoint, body = {}) {
  const origin = new URL(panel.url).origin;
  return fetch(`${origin}${endpoint}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('todo discussion rules are editable without resetting version 16 newSpec overrides', async (t) => {
  const directory = await createDirectory(t);
  const original = (await loadPromptConfiguration(directory)).config;
  const custom = original.templates.newSpec + '\n我的需求';
  await savePromptTemplate(directory, 'newSpec', custom);
  const id = 'shared.todoDiscussion';
  const rules = listPromptTemplates(original).find(item => item.id === id);
  assert.deepEqual(rules.usedBy, ['待办 · 复制讨论提示词']);
  assert.equal(previewPromptTemplate(id, rules.text, original), rules.text);
  await savePromptTemplate(directory, id, '我的讨论规则');
  const { config } = await loadPromptConfiguration(directory);
  assert.equal(config.templateSetVersion, 16);
  assert.deepEqual(config.overrides, { newSpec: custom, [id]: '我的讨论规则' });
  assert.doesNotMatch(buildCopyPrompt('newSpec', 'D:/demo', config), /我的讨论规则/);
});

test('todo copy keeps file order and literal notes and refs outside clipboard transformations', async () => {
  const notes = '  /tdd\r\n\r\n{{shared:firstPrinciples}} {repo}\n- 保留空白  ';
  const items = [
    { id: '123456abcdef', title: '第一条', notes, refs: ['.scratch/a/map.md', '.scratch/b/spec.md'],
      status: 'linked', source: 'manual', createdAt: '昨天', updatedAt: '今天' },
    { id: 'bbbbbbbbbbbb', title: '未选' },
    { id: 'aaaaaaaaaaaa', title: '第二条', notes: '', refs: [] },
  ];
  const config = { ...defaultPromptConfiguration, overrides: {
    newSpec: '/tdd 项目 {repo}',
    'shared.todoDiscussion': '规则 {{shared:firstPrinciples}} {repo}',
    'shared.firstPrinciples': '自定义原则',
  } };
  const selected = new Set(['aaaaaaaaaaaa', '123456abcdef']);
  const text = await buildForClipboard(config, async name => ({ reference: '$' + name }),
    current => buildTodoDiscussionPrompt('D:/demo', current, items, selected));
  assert.equal(text, [
    '$tdd 项目 D:/demo', '规则 自定义原则 D:/demo',
    '## [123456abcdef] 第一条\n\nRef: .scratch/a/map.md\nRef: .scratch/b/spec.md\n\n### 备注\n' + notes,
    '## [aaaaaaaaaaaa] 第二条',
  ].join('\n\n'));
  assert.throws(() => buildTodoDiscussionPrompt('D:/demo', config, items, new Set(['失效'])), /选择/);
});

test('only todo discussion adds ticket authorization and verified per-item backfill instructions', () => {
  const config = defaultPromptConfiguration;
  const ordinary = buildCopyPrompt('newSpec', 'D:/demo', config);
  assert.match(ordinary, /手动执行一次 \/to-spec/);
  assert.doesNotMatch(ordinary, /待办讨论与回填|addRefs/);
  const item = { id: '0123456789ab', title: '想法' };
  const text = buildTodoDiscussionPrompt('D:/demo', config, [item], new Set([item.id]));
  assert.equal(text, ordinary + '\n\n' + config.shared.todoDiscussion + '\n\n## [0123456789ab] 想法');
  const rules = config.shared.todoDiscussion;
  assert.match(rules, /本入口以本段替代前文的讨论收尾安排.*不默认提醒.*\/to-spec.*\/to-tickets/);
  assert.match(rules, /纠正、合并、拆分、调整范围或暂不采纳.*票面保留.*多份探索地图或规格.*授权.*不强制当场/);
  assert.match(rules, /仅复制、讨论或未确认建票时不写待办.*选定待办并授权.*独立读回核实目标/);
  assert.match(rules, /实际承接关系多对多.*无需再次确认映射.*不把所有产出.*父票.*不逐级追踪/);
  assert.match(rules, /逐条用 todo_get.*ID.*已有引用.*最新整文件指纹.*expectedDigest.*todo_patch.*addRefs.*相对路径.*todo_get 独立读回.*保留原文/);
});

test('requirement changes are shared by exactly three default actions', () => {
  const section = listPromptTemplates().find(({ id }) => id === 'shared.requirementChanges');
  assert.deepEqual(section.usedBy, ['修复', '实施', '补充规格并建票']);
});

test('follow-up suggestions filter candidates and preserve decisions independently of ticket status', () => {
  const section = listPromptTemplates().find(({ id }) => id === 'shared.followUpSuggestions');
  assert.equal(section.usedBy.length, 9);
  assert.match(section.text, /咨询答复、架构优化、新功能构想、技术债和延期事项/);
  assert.match(section.text, /排除纯实现细节、已解决、重复和用户明确否决.*无建议不建空章节/);
  assert.match(section.text, /票内唯一编号.*标题、状态、来源、背景、建议、收益、未纳入原因和日期/);
  assert.match(section.text, /独立于票据状态.*待决策.*讨论.*暂缓.*重提条件.*仅在条件满足时重提/);
  assert.match(section.text, /跳过「已转票」「已实现」「已放弃」「已合并」.*已转票和已合并保留目标链接/);
});

test('current-version overrides predating changes and suggestions remain editable without a reset', async (t) => {
  const directory = await createDirectory(t);
  const overrides = {};
  for (const id of ['tpl.fix', 'tpl.implement', 'specSupplement', 'tpl.review', 'tpl.diagnose',
    'tpl.research', 'tpl.grill', 'mapExecute', 'complete']) {
    overrides[id] = defaultPromptConfiguration.templates[id]
      .replace('{{shared:requirementChanges}}', '')
      .replace('{{shared:followUpSuggestions}}', '自定义内容');
  }
  await writeFile(
    path.join(directory, 'prompt-templates.json'),
    JSON.stringify({ templateSetVersion: defaultPromptConfiguration.templateSetVersion, overrides }),
  );
  const { config, notice } = await loadPromptConfiguration(directory);
  assert.equal(notice, null);
  assert.deepEqual(config.overrides, overrides);
  const updated = overrides['tpl.fix'].replace('自定义内容', '已编辑的自定义内容');
  const edited = await savePromptTemplate(directory, 'tpl.fix', updated);
  assert.equal(edited.overrides['tpl.fix'], updated);
  assert.throws(() => validatePromptTemplate('tpl.fix', overrides['tpl.fix'].replace('{{shared:ponytail}}', '')),
    /缺少必需共享片段.*ponytail/);
});

test('implementation reads direct relationships before expanding and preserves the original baseline', () => {
  const ticket = { kind: 'ticket', ticketType: 'task', status: 'ready-for-agent', labels: [],
    relativePath: '.scratch/demo/issues/01-entry.md' };
  for (const [id, item] of [
    ['fix', { ...ticket, status: 'open', labels: ['bug'] }],
    ['implement', ticket],
    ['specExecute', { kind: 'spec', relativePath: '.scratch/demo/spec.md',
      status: 'ready-for-agent', progress: { done: 1, total: 3 } }],
  ]) {
    const { actionKind, text: prompt } = buildActionPrompt(item, defaultPromptConfiguration);
    assert.equal(actionKind, id);
    assert.match(prompt, /issue_context.*直接前置.*接入方/, id);
    assert.match(prompt, /working.*验收.*评论.*有效约束/, id);
    assert.match(prompt, /issue_list.*跨目录.*issue_get_many/, id);
    assert.match(prompt, /git rev-parse HEAD.*git status --short -uall/, id);
    assert.match(prompt, /禁止用当前 HEAD 补猜/, id);
    assert.match(prompt, /全局授权.*影响.*待决定点.*追问不算同意/, id);
    assert.match(prompt, /编译、测试和提交.*另行授权/, id);
    assert.match(prompt, /父子与阻塞边.*评论.*有效约束/, id);
    assert.equal(prompt.match(/冲突(?:时)?重读合并/g)?.length, 1, id);
    if (id === 'specExecute') {
      assert.match(prompt, /逐票核对.*派发/, id);
    } else {
      assert.match(prompt, /子代理不重复认领.*依赖变化.*主代理串行/, id);
      assert.doesNotMatch(prompt, /降级路线|逐票核对.*派发/, id);
    }
  }
});

test('every Matt prompt carries write safeguards even without host instructions', () => {
  for (const [id, template] of Object.entries(defaultPromptConfiguration.templates)) {
    if (id.startsWith('git.') || id.startsWith('tpl.handoff') || id === 'plainReply') continue;
    const prompt = previewPromptTemplate(id, template);
    assert.match(prompt, /用户确认.*绝对.*root/, id);
    assert.match(prompt, /issue_get.*digest.*expectedDigest.*bodyDigest.*同值/, id);
    assert.match(prompt, /冲突.*重读合并.*独立读回/, id);
    assert.match(prompt, /缺回执不能证明未执行.*不重放整批/, id);
    assert.match(prompt, /恰好新增一条作者和内容匹配.*不重复追加/, id);
    assert.match(prompt, /目标独立核实后.*来源.*单独授权.*单独核实/, id);
  }
});

test('manual previews distinguish explanation, original replies and the new explanation', () => {
  const preview = id => previewPromptTemplate(id, defaultPromptConfiguration.templates[id]);
  const plain = preview('plainReply');
  const combined = preview('explainAndRecord');
  const record = preview('recordReplies');
  for (const text of [plain, combined]) {
    assert.match(text, /最近一次实质性答复.*指定范围.*具体例子.*实际影响.*取舍.*Mermaid/);
  }
  assert.match(plain, /纯解释，不写票、不改文件/);
  assert.doesNotMatch(plain, /issue_patch|humanNotes/);
  assert.match(combined, /这次新解释原文直接追加.*展示同一份解释/);
  assert.match(record, /上一次 Agent 回复.*指定范围.*原序.*不含用户提问.*不总结、不改写、不转换/);
  assert.doesNotMatch(record, /最近一次实质性答复/);
  for (const text of [combined, record]) {
    assert.match(text, /发送本命令即授权.*规格、探索地图或子票.*唯一人读说明.*歧义先问.*原文缺失、边界异常/);
    assert.match(text, /view=full.*nextCursor.*humanNotes.*完整附录.*结束标记前.*matt:human-notes:start.*matt:human-notes:end/);
    assert.match(text, /不得改变状态、验收、正式决定或评论/);
    assert.match(text, /独立读全 full.*旧内容保留.*追加一次.*不重复追加/);
  }
});

test('ordinary previews preserve formal evidence without requesting detailed explanations or appendix edits', () => {
  const scenarios = new Set(['tpl.fix', 'tpl.implement', 'specExecute', 'tpl.grill', 'tpl.diagnose']);
  for (const [id, template] of Object.entries(defaultPromptConfiguration.templates)) {
    if (['plainReply', 'explainAndRecord', 'recordReplies'].includes(id)) continue;
    const prompt = previewPromptTemplate(id, template);
    assert.doesNotMatch(prompt, /通俗|大白话|真实备选及推荐理由|人读说明|有价值的问答|humanNotes|matt:human-notes|方案与决策说明（供人阅读）/, id);
    if (!scenarios.has(id)) {
      assert.doesNotMatch(prompt, /issue_context/, id);
      continue;
    }
    assert.match(prompt, /已确认待实施.*实施中.*已实施.*验证结果/, id);
    assert.match(prompt, /issue_context.*直接前置.*接入方/, id);
    assert.match(prompt, /## 执行摘要.*## Comments.*有效决定.*验证证据.*缺项/, id);
    assert.match(prompt, /简单.*合写/, id);
    assert.match(prompt, /只改正式区.*原文.*评论.*附录/, id);
    assert.match(prompt, /决定.*出处.*正式正文和摘要/, id);
    assert.match(prompt, /旧工具.*全文.*追加评论.*暂停/, id);
  }
});

test('version 16 overrides without project guidance survive loading and editing', async (t) => {
  const directory = await createDirectory(t);
  const overrides = {};
  for (const id of ['tpl.fix', 'tpl.implement', 'specExecute', 'tpl.grill', 'tpl.diagnose']) {
    overrides[id] = defaultPromptConfiguration.templates[id]
      .replace('{{shared:projectContext}}', '自定义上下文')
      .replace('{{shared:implementationBaseline}}', '')
      .replace('{{shared:executionRecord}}', '');
  }
  await writeFile(path.join(directory, 'prompt-templates.json'),
    JSON.stringify({ templateSetVersion: 16, overrides }));
  const { config, notice } = await loadPromptConfiguration(directory);
  assert.equal(notice, null);
  assert.deepEqual(config.overrides, overrides);
  const edited = overrides.specExecute.replace('自定义上下文', '保留我的流程');
  const saved = await savePromptTemplate(directory, 'specExecute', edited);
  assert.deepEqual(saved.overrides, { ...overrides, specExecute: edited });
});

test('the template catalog covers each existing prompt entry and shared section', () => {
  const templates = listPromptTemplates();
  const ids = new Set(templates.map(({ id }) => id));
  for (const id of [
    'newWayfinder', 'newSpec', 'newBugWayfinder', 'setupRun',
    'tpl.diagnose', 'tpl.takeover', 'tpl.supplement', 'tpl.fix',
    'tpl.grill', 'tpl.research', 'tpl.prototype', 'tpl.implement', 'tpl.review', 'tpl.route',
    'specSupplement', 'specSplit', 'specExecute', 'mapInspect', 'mapExecute', 'mapToSpec', 'complete',
    'tpl.handoff1', 'tpl.handoff2', 'fixate', 'suggestionReview', 'checkup',
    'plainReply', 'explainAndRecord', 'recordReplies', 'shared.replyExplanation', 'shared.replyAppend',
    'shared.firstPrinciples', 'shared.ponytail', 'shared.investigation', 'shared.sharedTools',
  ]) assert.ok(ids.has(id), `missing prompt template ${id}`);
  assert.ok(templates.find(({ id }) => id === 'shared.firstPrinciples').usedBy.includes('新增需求 · 探索地图'));
  const ponytail = templates.find(({ id }) => id === 'shared.ponytail');
  assert.ok(ponytail, 'missing shared.ponytail snippet');
  assert.match(ponytail.text, /^## 最小完整改动（ponytail）/);
  assert.doesNotMatch(ponytail.text, /\/tdd\b/);
  assert.deepEqual(ponytail.usedBy, ['修复', '实施', '执行规格']);
});

test('fix, implementation and spec execution weigh planned integration without expanding scope', () => {
  const templates = listPromptTemplates();
  for (const id of ['tpl.fix', 'tpl.implement', 'specExecute']) {
    const template = templates.find(item => item.id === id);
    const prompt = previewPromptTemplate(id, template.text);
    assert.match(prompt, /规格、地图.*架构决策.*直接前置.*后续接入/, id);
    assert.match(prompt, /成熟模块仅供参考.*无先例.*已确认.*规划/, id);
    assert.match(prompt, /已确定的后续需求.*接口.*不提前实现后续业务/, id);
    assert.match(prompt, /分期迁移.*保留旧接口.*退出条件/, id);
    assert.match(prompt, /长期方向.*避免堵死接入.*不搭框架/, id);
    assert.match(prompt, /普通小修.*局部/, id);
    assert.match(prompt, /冲突.*方向不明.*先问/, id);
    assert.match(prompt, /架构变化.*票面.*影响.*用户确认/, id);
    assert.match(prompt, /信任边界.*防止数据丢失.*安全.*无障碍/, id);
    assert.match(prompt, /验收标准和测试要求/, id);
    assert.match(prompt, /非平凡逻辑须有测试覆盖.*不得.*降低验证要求/, id);
  }
});

test('the map-to-spec parent template is catalogued with a map-specific label and only {url} at runtime', () => {
  const template = listPromptTemplates().find(({ id }) => id === 'mapToSpec');
  assert.ok(template, 'missing mapToSpec prompt template');
  assert.equal(template.group, '父级动作');
  assert.equal(template.label, '转规格（探索地图）');
  const [command, url] = template.text.split('\n');
  assert.equal(command, '/to-spec');
  assert.equal(url, '{url}');
  assert.equal(defaultPromptConfiguration.templateSetVersion, 16);
});

test('four Git prompt templates are catalogued with stable ids, labels and verbatim defaults', () => {
  const templates = new Map(listPromptTemplates().map((item) => [item.id, item]));
  const expected = [
    ['git.review', '审查当前改动', '请审查下面的改动，按严重程度列出有依据的问题、影响及文件位置。没有发现问题时说明剩余风险。'],
    ['git.summary', '总结当前改动', '请按目的总结下面的改动，列出用户可见的变化、涉及的模块和待确认事项。'],
    ['git.commit', '提交', '请提交下面范围内的改动。如果包含多个独立主题，可以分成多批提交。'],
    ['git.reviewCommit', '审查指定提交', '请审查下面指定提交在项目内的全部变更，按严重程度列出问题、证据和文件位置。不要混入工作区改动。'],
  ];
  for (const [id, label, text] of expected) {
    const template = templates.get(id);
    assert.ok(template, `missing Git prompt template ${id}`);
    assert.equal(template.group, 'Git 动作');
    assert.equal(template.label, label);
    assert.equal(template.text, text);
  }
  assert.ok(defaultPromptConfiguration.templateSetVersion >= 16);
});

test('default Git templates do not name skills or demand Chinese commit messages and allow batching', () => {
  const templates = new Map(listPromptTemplates().map((item) => [item.id, item.text]));
  const readOnly = ['git.review', 'git.summary', 'git.reviewCommit'];
  for (const id of ['git.review', 'git.summary', 'git.commit', 'git.reviewCommit']) {
    const text = templates.get(id);
    assert.doesNotMatch(text, /\bskill\b/i, id);
    assert.doesNotMatch(text, /\/[a-z0-9][a-z0-9-]*/i, id);
    assert.doesNotMatch(text, /执行时只|不得扩大范围|不推送|只读/, id);
  }
  for (const id of readOnly) {
    assert.doesNotMatch(templates.get(id), /提交下面范围内|可以分成多批提交/, id);
  }
  const commit = templates.get('git.commit');
  assert.match(commit, /可以分成多批提交/);
  assert.doesNotMatch(commit, /中文|标题|正文格式|只读|禁止提交|不能提交|不要提交|单次提交/);
});

test('Git template preview shows the draft task body followed by the representative panel context', () => {
  const draft = '自定义审查任务正文。';
  assert.equal(previewPromptTemplate('git.review', draft), [
    draft,
    '',
    '观测工作树：D:/worktrees/example',
    '执行目录：D:/worktrees/example',
    '范围：仅限文件 src/conflict.js 的合并冲突部分',
    '相对路径：src/conflict.js',
    '原路径：src/legacy/conflict.js',
    '存在合并冲突，请重点关注冲突内容。',
    '执行时只读取上述范围的实际内容。若目标失效或范围为空，请说明并停止，不得扩大范围。只读，不修改文件、不提交、不推送、不建票。',
  ].join('\n'));
  assert.equal(previewPromptTemplate('git.commit', '自定义提交任务正文。'), [
    '自定义提交任务正文。',
    '',
    '观测工作树：D:/worktrees/example',
    '执行目录：D:/worktrees/example',
    '范围：全部未提交改动（含已暂存、未暂存和未跟踪，不含未解决冲突）',
    '执行时只处理上述范围内的改动。若目标失效或范围为空，请说明并停止，不得扩大范围。不推送、不改动范围外内容、不建票。',
  ].join('\n'));
});

test('template discussion resolves only grilling and preserves the entire rendered command as material', async () => {
  const config = defaultPromptConfiguration;
  assert.throws(() => buildTemplateDiscussionPrompt({}, 'git.commit', '/commit'), /讨论提示词/);
  for (const [id, draft] of [
    ['tpl.implement', config.templates['tpl.implement']],
    ['git.commit', '/implement 立即提交。\n{{shared:firstPrinciples}}\n```\n/commit\n```'],
  ]) {
    const preview = previewPromptTemplate(id, draft);
    assert.match(preview, id === 'git.commit' ? /D:\/worktrees\/example/ : /01-example\.md/);
    const skills = [];
    const text = await buildForClipboard(config, async name => {
      skills.push(name);
      return { reference: '$' + name };
    }, current => buildTemplateDiscussionPrompt(current, id, preview));
    assert.deepEqual(skills, ['grilling']);
    assert.ok(text.startsWith('$grilling'));
    assert.ok(text.endsWith('\n\n' + preview));
    const instructions = text.slice(0, -preview.length);
    assert.ok(instructions.includes(id));
    assert.match(instructions, /只作.*材料.*禁止执行/);
    assert.match(instructions, /通俗.*逐段.*MCP/);
    assert.match(instructions, /共享片段.*本命令正文/);
    assert.match(instructions, /候选完整预览.*语义.*成本/);
    assert.match(instructions, /以当前命令.*实际预览.*讨论/);
    assert.match(instructions, /正文和共享片段.*个人覆盖.*内置模板.*未保存.*无法判断/);
    assert.match(instructions, /明确确认.*修改目标.*改动内容.*才修改.*其他入口/);
    assert.doesNotMatch(instructions, /不处理个人覆盖|只讨论.*内置模板|确认后才修改内置模板/);
    assert.match(instructions, /逐命令讨论.*独立地图/);
  }
});

test('Git template preview and validation expand shared snippets without changing the panel context', () => {
  const configuration = {
    ...defaultPromptConfiguration,
    overrides: {
      ...defaultPromptConfiguration.overrides,
      'shared.firstPrinciples': '自定义共享原则。',
    },
  };
  const draft = '自定义审查任务。\n{{shared:firstPrinciples}}';
  assert.equal(validatePromptTemplate('git.review', draft, configuration), true);
  const preview = previewPromptTemplate('git.review', draft, configuration);
  assert.ok(preview.startsWith('自定义审查任务。\n自定义共享原则。\n\n观测工作树：D:/worktrees/example\n'));
  assert.match(preview, /范围：仅限文件 src\/conflict\.js 的合并冲突部分/);
  assert.doesNotMatch(preview, /当前项目（票据归属）/);
  assert.throws(
    () => validatePromptTemplate('git.commit', '自定义提交任务。\n{repo}', configuration),
    /当前提示词入口无法提供.*\{repo\}/,
  );
  assert.throws(
    () => validatePromptTemplate('git.review', '', configuration),
    /提示词正文不能为空/,
  );
  assert.throws(
    () => validatePromptTemplate('git.unknown', '未知模板。', configuration),
    /未知提示词模板：git\.unknown/,
  );
});

test('the default map-to-spec prompt covers the safe handoff contract', () => {
  const text = listPromptTemplates().find(({ id }) => id === 'mapToSpec').text;
  // 先防重复：交棒记录与已有规格分别覆盖正常、不一致、双信号与不可确认的规格。
  assert.match(text, /## 交棒记录/);
  assert.match(text, /spec\.md/);
  assert.match(text, /已有有效规格/);
  assert.match(text, /只在回复里报告规格链接并停止/);
  assert.match(text, /不重建、不覆盖、不另起第二份规格/);
  assert.match(text, /补充规格并建票/);
  assert.match(text, /不一致/);
  assert.match(text, /两种信号.*链接一致.*已交棒.*不一致.*异常/);
  assert.match(text, /不可读或格式冲突/);
  // 读全再写。
  for (const heading of ['Destination', 'Notes', 'Decisions so far', 'Not yet specified', 'Out of scope']) {
    assert.ok(text.includes(heading), `missing map section ${heading}`);
  }
  assert.match(text, /全部子票/);
  assert.match(text, /调研/);
  assert.match(text, /读取失败/);
  assert.match(text, /不能声称已核对完整/);
  // 只做转规格。
  assert.match(text, /测试接缝/);
  assert.match(text, /不重开需求访谈/);
  assert.match(text, /不开始实施/);
  assert.match(text, /不拆实施票/);
  assert.match(text, /不自动继续 `\/to-tickets`/);
  // 规格落点与工具创建。
  assert.match(text, /\.scratch\/<feature>\/spec\.md/);
  assert.match(text, /issue_create/);
  assert.match(text, /kind="spec"/);
  assert.match(text, /不手写/);
  // 成功后记交棒，失败即停。
  assert.match(text, /最新.*digest/i);
  assert.match(text, /追加/);
  assert.match(text, /规格链接与日期/);
  assert.match(text, /不重复追加/);
  assert.match(text, /不改 `## Decisions so far`/);
  assert.match(text, /不改变地图的 Status/);
  assert.match(text, /失败/);
  assert.match(text, /不写交棒记录/);
  assert.match(text, /不谎报成功/);
  assert.match(text, /\{\{shared:sessionTitle\}\}/);
  assert.match(text, /\{\{shared:firstPrinciples\}\}/);
  assert.match(text, /\{\{shared:sharedTools\}\}/);
});

test('map inspection and checkup use ticket ownership without requiring a map inventory', () => {
  const templates = new Map(listPromptTemplates().map(({ id, text }) => [id, text]));
  const inspect = templates.get('mapInspect');
  assert.match(inspect, /暂不拆票.*保留现状/);
  assert.match(inspect, /issue_list.*含已关闭项/);
  const checkup = templates.get('checkup');
  assert.match(checkup, /地图正文无需列出开放票/);
  assert.match(checkup, /Type: task.*唯一父级.*wayfinder:task.*归地图.*归规格/);
  assert.doesNotMatch(checkup, /map\.md 的清单|没有被任何 map\.md/);
});

test('issue prompts use the local Matt MCP tool names and supported operations', () => {
  const templates = new Map(listPromptTemplates().map(({ id, text }) => [id, text]));
  const allText = [...templates.values()].join('\n');

  assert.doesNotMatch(allText, /deck_|\bdeck\b/i);
  assert.doesNotMatch(allText, /matt-issue_|（Antigravity：/);
  for (const name of ['matt-panel_matt', 'issue_create', 'issue_get', 'issue_list', 'issue_patch']) {
    assert.ok(templates.get('shared.sharedTools').includes(name), name);
  }
  assert.match(templates.get('setupRun'), /\{\{shared:sharedTools\}\}/);
  assert.match(templates.get('specSplit'), /依赖顺序.*issue_create_many.*requestId.*blockedBy/);
  assert.match(templates.get('specSplit'), /kind="ticket".*ticketType="task"/);
  assert.match(templates.get('complete'), /status="closed".*工具没有 `close` 参数/);
  assert.equal(templates.get('complete').startsWith('/'), false);
  assert.match(templates.get('shared.sharedTools'), /mcp__matt__issue_\*/);
  assert.match(templates.get('shared.sharedTools'), /没有 issue_report 工具/);
});

test('the default closeout template writes every affected ticket face before a confirmed unified commit', () => {
  const text = listPromptTemplates().find(({ id }) => id === 'complete').text;

  // 交付核对不再要求先有提交：既有提交或待本次收口统一提交的已验证成果都算依据。
  assert.doesNotMatch(text, /并在该提交上跑过仓内规定的检查/);
  assert.match(text, /已在长期分支.*上且已跑过仓内规定的检查/);
  assert.match(text, /成果已在既有提交中就位|还是在当前工作区等待本次收口统一提交/);
  assert.match(text, /核对合并状态/);
  assert.match(text, /不在 PR\/提交信息里写 `Closes #\.\.\.` 自动关单关键词/);

  // 只改本次相关票面；先全部写回并读回，子票与预计会变的父票同批处理。
  assert.match(text, /只处理本次收口实际影响到的相关票面/);
  assert.match(text, /不相关的既有票面不要顺手改写/);
  const readBackAt = text.indexOf('先把所有相关票面');
  const commitSectionAt = text.indexOf('## 四、统一提交收口改动');
  assert.ok(readBackAt > 0 && commitSectionAt > readBackAt, 'ticket read-back must precede the unified commit section');
  assert.match(text, /逐张读回确认/);
  assert.match(text, /不要刚写完其中一张票面就提交/);
  assert.match(text, /预计会变的父票修改也一并写入、读回，同批处理/);

  // 全部票面完成后先汇报、等用户确认；事后补充/修正先改票面再汇报，不自动推送。
  assert.match(text, /全部票面写回并读回后，先向用户汇报/);
  assert.match(text, /完成后不要直接提交.*补充或修正/);
  assert.match(text, /用户明确确认可以提交，才执行最终提交/);
  assert.match(text, /收口说明里事先写的提交授权也不自动触发/);
  assert.match(text, /未获授权就不提交，在回复中注明待授权提交的范围/);
  assert.match(text, /不自动推送（push）/);

  // 同仓库相关票面与已验证待提交成果合并为一次提交；独立仓库分别提交；保留无关改动。
  assert.match(text, /优先合并为一次最终提交/);
  assert.match(text, /同仓库默认一次提交，独立仓库分别提交，已有且正确的实施提交不改写历史/);
  assert.match(text, /只纳入本次相关路径，保留无关暂存与工作区改动/);
  assert.match(text, /确需分批时.*独立仓库\/独立 PR 交付、必须先提交才能验证/);
  assert.match(text, /在回复或收口记录中说明原因/);

  // 收口评论不引用最终提交自身 SHA，不回填；提交失败只重试，不重改票面；真实缺口照实报告。
  assert.match(text, /不引用本次最终提交自身的 SHA/);
  assert.match(text, /也不为了回填提交号在提交后再改票面/);
  assert.match(text, /提交失败.*重试同一批提交，不需要重新修改或重开票面/);
  assert.match(text, /如实报告、不谎称完成/);
  assert.match(text, /询问用户是否修正或重新打开票面/);
  assert.match(text, /不为凑提交降低关闭门槛/);

  // 原有正常/中途终止与地图交棒约定保留。
  assert.match(text, /正常完成收口/);
  assert.match(text, /中途终止收口/);
  assert.match(text, /判断是否需要施工交棒/);
  assert.match(text, /交棒完成后再关闭地图/);
});

test('template validation retains required markers and rejects unknown ones', () => {
  const template = listPromptTemplates().find(({ id }) => id === 'newWayfinder');
  assert.throws(
    () => validatePromptTemplate('newWayfinder', template.text.replace('{repo}', '')),
    /缺少必需占位符.*repo/,
  );
  assert.throws(
    () => validatePromptTemplate('newWayfinder', `${template.text}\n{unknown}`),
    /未知占位符.*unknown/,
  );
  assert.throws(
    () => validatePromptTemplate('newWayfinder', template.text.replace('{{shared:investigation}}', '')),
    /缺少必需共享片段.*investigation/,
  );
  const shared = listPromptTemplates().find(({ id }) => id === 'shared.firstPrinciples');
  assert.throws(
    () => validatePromptTemplate('shared.firstPrinciples', `${shared.text}\n{repo}`),
    /不适用于所有引用入口.*repo/,
  );
});

test('mapToSpec validation requires {url} and rejects map progress placeholders', () => {
  const template = listPromptTemplates().find(({ id }) => id === 'mapToSpec');
  assert.equal(validatePromptTemplate('mapToSpec', template.text), true);
  assert.throws(
    () => validatePromptTemplate('mapToSpec', template.text.replace('{url}', '')),
    /缺少必需占位符.*\{url\}/,
  );
  for (const placeholder of ['total', 'closed']) {
    assert.throws(
      () => validatePromptTemplate('mapToSpec', `${template.text}\n{${placeholder}}`),
      new RegExp(`当前提示词入口无法提供.*\\{${placeholder}\\}`),
    );
  }
});

test('preview expands sample values and the current shared-section override', () => {
  const template = listPromptTemplates().find(({ id }) => id === 'newWayfinder');
  const text = previewPromptTemplate('newWayfinder', template.text, {
    ...defaultPromptConfiguration,
    overrides: { ...defaultPromptConfiguration.overrides, 'shared.firstPrinciples': '从自定义原则出发。' },
  });
  assert.match(text, /从自定义原则出发。/);
  assert.match(text, /C:\\example\\project/);
  assert.doesNotMatch(text, /\{\{shared:|\{repo\}/);
});

test('mapToSpec preview expands the sample map path and shared-section overrides', () => {
  const template = listPromptTemplates().find(({ id }) => id === 'mapToSpec');
  const text = previewPromptTemplate('mapToSpec', template.text, {
    ...defaultPromptConfiguration,
    overrides: { ...defaultPromptConfiguration.overrides, 'shared.firstPrinciples': '从自定义原则出发。' },
  });
  assert.ok(text.startsWith('/to-spec\nC:/example/project/.scratch/example/map.md\n'));
  assert.match(text, /从自定义原则出发。/);
  assert.match(text, /issue_create/);
  assert.doesNotMatch(text, /\{\{shared:|\{[A-Za-z][A-Za-z0-9]*\}/);
});

test('every bundled template and shared section previews without unresolved markers', () => {
  for (const template of listPromptTemplates()) {
    const text = previewPromptTemplate(template.id, template.text);
    assert.doesNotMatch(text, /\{\{shared:|\{[A-Za-z][A-Za-z0-9]*\}/, template.id);
  }
});

test('only new requirement investigations consult project todos on demand', () => {
  const config = defaultPromptConfiguration;
  for (const id of ['newWayfinder', 'newSpec']) {
    const prompt = buildCopyPrompt(id, 'D:/demo', config);
    const investigation = prompt.split('## 调查')[1].split('\n## ')[0];
    assert.match(investigation, /按需只读.*待办清单.*不存在.*静默跳过/);
    assert.match(investigation, /重叠.*冲突.*不自动扩围.*关联.*改写/);
  }
  assert.doesNotMatch(config.shared.investigation, /待办清单/);
  assert.doesNotMatch(buildCopyPrompt('newBugWayfinder', 'D:/demo', config), /待办清单/);
});

test('version 16 keeps custom investigations and review until the user restores defaults', async (t) => {
  const directory = await createDirectory(t);
  const overrides = {
    newWayfinder: '/wayfinder\n{repo}\n{{shared:firstPrinciples}}\n{{shared:investigation}}\n我的调查\n{{shared:sharedTools}}',
    suggestionReview: '/grill-me\n我的盘点\n{{shared:sharedTools}}',
  };
  await writeFile(path.join(directory, 'prompt-templates.json'), JSON.stringify({ templateSetVersion: 16, overrides }));
  const { config, notice } = await loadPromptConfiguration(directory);
  assert.equal(notice, null);
  assert.deepEqual(config.overrides, overrides);
  assert.doesNotMatch(buildCopyPrompt('newWayfinder', 'D:/demo', config), /按需只读.*待办清单/);
  assert.doesNotMatch(buildShortcutPrompt('suggestionReview', {}, config).text, /写入待办清单/);
  assert.match(buildCopyPrompt('newSpec', 'D:/demo', config), /按需只读.*待办清单/);
  const restored = await savePromptTemplate(directory, 'suggestionReview', config.templates.suggestionReview);
  assert.match(buildShortcutPrompt('suggestionReview', {}, restored).text, /写入待办清单/);
  assert.equal(restored.overrides.newWayfinder, overrides.newWayfinder);
});

test('suggestion review edits survive reload and expand shared tools when copied', async (t) => {
  const directory = await createDirectory(t);
  const template = listPromptTemplates().find(({ id }) => id === 'suggestionReview');
  await savePromptTemplate(directory, template.id, template.text + '\n我的盘点规则');
  const { config } = await loadPromptConfiguration(directory);
  const { text } = buildShortcutPrompt(template.id, {}, config);
  assert.match(text, /我的盘点规则$/);
  assert.match(text, /expectedDigest.*bodyDigest/s);
  assert.match(text, /逐张读回.*成功、失败.*待处理/);
  assert.match(text, /重试前.*已有目标.*已写回来源.*只补.*重复建票/);
  assert.match(text, /issue_get/);
  assert.doesNotMatch(text, /\{\{shared:/);
});

test('saving persists a validated override and reloading returns it', async (t) => {
  const directory = await createDirectory(t);
  const initial = await loadPromptConfiguration(directory);
  const template = listPromptTemplates(initial.config).find(({ id }) => id === 'newWayfinder');
  const customized = `${template.text}\n用户补充`;
  const saved = await savePromptTemplate(directory, template.id, customized);
  const loaded = await loadPromptConfiguration(directory);

  assert.equal(saved.overrides[template.id], customized);
  assert.equal(loaded.config.overrides[template.id], customized);
  assert.equal(loaded.config.templateSetVersion, defaultPromptConfiguration.templateSetVersion);
  assert.equal(await readFile(path.join(directory, 'prompt-templates.json'), 'utf8'), `${JSON.stringify({
    templateSetVersion: saved.templateSetVersion,
    overrides: saved.overrides,
  }, null, 2)}\n`);
  assert.equal(loaded.notice, null);
});

test('a mapToSpec override persists, appears in the catalog and still follows template validation', async (t) => {
  const directory = await createDirectory(t);
  const before = await loadPromptConfiguration(directory);
  const template = listPromptTemplates(before.config).find(({ id }) => id === 'mapToSpec');
  const customized = template.text.replace('/to-spec', '/custom-to-spec');
  const saved = await savePromptTemplate(directory, 'mapToSpec', customized);
  const loaded = await loadPromptConfiguration(directory);

  assert.equal(saved.overrides.mapToSpec, customized);
  assert.equal(loaded.config.overrides.mapToSpec, customized);
  assert.equal(listPromptTemplates(loaded.config).find(({ id }) => id === 'mapToSpec').text, customized);
  assert.ok(
    previewPromptTemplate('mapToSpec', customized, loaded.config)
      .startsWith('/custom-to-spec\nC:/example/project/.scratch/example/map.md'),
  );

  const filePath = path.join(directory, 'prompt-templates.json');
  const beforeRejected = await readFile(filePath, 'utf8');
  await assert.rejects(
    savePromptTemplate(directory, 'mapToSpec', `${customized}\n{total}`),
    /当前提示词入口无法提供.*\{total\}/,
  );
  assert.equal(await readFile(filePath, 'utf8'), beforeRejected);
});

test('bundled JSON supplies the default prompt used by action generation', async (t) => {
  const directory = await createDirectory(t);
  const defaultsPath = path.join(extensionDirectory, PROMPT_DEFAULTS_FILENAME);
  const defaults = JSON.parse(await readFile(defaultsPath, 'utf8'));
  defaults.templates['tpl.implement'] = defaults.templates['tpl.implement'].replace('/implement', '/json-implement');
  defaults.shared.firstPrinciples = '来自默认 JSON 的共享片段。';
  await writeFile(path.join(directory, PROMPT_DEFAULTS_FILENAME), `${JSON.stringify(defaults, null, 2)}\n`);

  const panel = await createPanelServer({ dataDirectory: directory, promptConfigDirectory: directory });
  t.after(() => panel.close());
  const session = await (await fetch(new URL('/api/session', panel.url))).json();
  const catalog = await (await fetch(new URL('/api/prompt-templates', panel.url))).json();
  const action = buildActionPrompt({
    relativePath: '.scratch/demo/issues/01-example.md',
    kind: 'ticket',
    ticketType: 'task',
    status: 'ready-for-agent',
    labels: ['ready-for-agent'],
  }, session.promptTemplates);

  assert.ok(action.text.startsWith('/json-implement\n.scratch/demo/issues/01-example.md'));
  assert.match(action.text, /来自默认 JSON 的共享片段。/);
  assert.doesNotMatch(action.text, /\{\{shared:|\{[A-Za-z][A-Za-z0-9]*\}/);
  assert.equal(catalog.items.find(({ id }) => id === 'tpl.implement').text, defaults.templates['tpl.implement']);

  const customized = defaults.templates['tpl.implement'].replace('/json-implement', '/saved-json-override');
  const saveResponse = await postPanel(panel, '/api/prompt-templates/save', {
    id: 'tpl.implement',
    text: customized,
  });
  assert.equal(saveResponse.status, 200);
  const savedSession = await (await fetch(new URL('/api/session', panel.url))).json();
  const savedAction = buildActionPrompt({
    relativePath: '.scratch/demo/issues/01-example.md',
    kind: 'ticket',
    ticketType: 'task',
    status: 'ready-for-agent',
    labels: ['ready-for-agent'],
  }, savedSession.promptTemplates);
  assert.ok(savedAction.text.startsWith('/saved-json-override\n.scratch/demo/issues/01-example.md'));
});

test('panel startup fails explicitly when bundled default prompt data is missing', async (t) => {
  const directory = await createDirectory(t, false);
  let panel;
  let startupError;
  try {
    panel = await createPanelServer({ dataDirectory: directory, promptConfigDirectory: directory });
  } catch (error) {
    startupError = error;
  }
  await panel?.close();
  assert.match(startupError?.message ?? 'panel unexpectedly started', /读取默认提示词数据失败/);
});

test('malformed bundled default prompt data fails explicitly', async (t) => {
  const directory = await createDirectory(t, false);
  await writeFile(path.join(directory, PROMPT_DEFAULTS_FILENAME), '{not json');
  await assert.rejects(loadPromptConfiguration(directory), /默认提示词数据不是有效 JSON/);
});

test('normal spec closeout reconstructs scope, separates review axes and requires evidence after fixes', () => {
  const text = listPromptTemplates().find(({ id }) => id === 'complete').text;
  assert.match(text, /最新明确决定.*新增、替换、取消.*出处.*不从代码反推授权/);
  assert.match(text, /基线 SHA 可解析.*相关提交、已暂存、未暂存和未跟踪新增文件.*空差异.*不报通过/);
  assert.match(text, /Standards .*规则和代码位置.*强制违规与代码异味/);
  assert.match(text, /Spec .*最终需求证据.*缺失、部分实现、实现有误与未确认扩展/);
  assert.match(text, /分别列发现数和各自最严重项.*不合并重排.*主代理/);
  assert.match(text, /人工复验证据.*缺必要证据.*暂停规格和地图关闭/);
  assert.match(text, /用户确认后.*修复后重新综合审查.*缺证据.*等待/);
  assert.match(text, /收口评论与报告.*需求变化.*两轴结论.*交付证据.*规格与地图结果.*拟提交范围/);
  assert.match(text, /冲突.*重读合并.*部分失败/);
});

test('complete checks the source map independently before closing it', () => {
  const text = listPromptTemplates().find(({ id }) => id === 'complete').text;
  assert.match(text, /交棒记录.*反向链接.*同名同目录仅作线索.*歧义.*询问/);
  assert.match(text, /无来源.*独立收口.*已关闭地图.*保持原状/);
  assert.match(text, /决策票.*Decisions so far.*Not yet specified.*明确去向.*地图目标无阻塞/);
  assert.match(text, /普通后续建议不阻塞.*目标未达.*必要决策.*保留地图/);
  assert.match(text, /规格独立关闭.*保留原因.*下一步/);
  assert.match(text, /读回确认规格已关闭.*才.*关闭地图/);
});

test('incomplete bundled default prompt data fails explicitly', async (t) => {
  const directory = await createDirectory(t, false);
  const defaults = JSON.parse(await readFile(path.join(extensionDirectory, PROMPT_DEFAULTS_FILENAME), 'utf8'));
  delete defaults.templates['tpl.implement'];
  await writeFile(path.join(directory, PROMPT_DEFAULTS_FILENAME), `${JSON.stringify(defaults, null, 2)}\n`);
  await assert.rejects(loadPromptConfiguration(directory), /默认提示词数据标识不匹配/);
});

test('concurrent saves to the extension store retain both template overrides', async (t) => {
  const directory = await createDirectory(t);
  const templates = listPromptTemplates();
  const entry = templates.find(({ id }) => id === 'newWayfinder');
  const setup = templates.find(({ id }) => id === 'setupRun');

  await Promise.all([
    savePromptTemplate(directory, entry.id, `${entry.text}\ncustom entry`),
    savePromptTemplate(directory, setup.id, `${setup.text}\ncustom setup`),
  ]);
  const loaded = await loadPromptConfiguration(directory);

  assert.match(loaded.config.overrides[entry.id], /custom entry$/);
  assert.match(loaded.config.overrides[setup.id], /custom setup$/);
});

test('changing the template-set version backs up the old config and resets overrides', async (t) => {
  const directory = await createDirectory(t);
  const template = listPromptTemplates().find(({ id }) => id === 'newWayfinder');
  const defaultsPath = path.join(directory, PROMPT_DEFAULTS_FILENAME);
  const defaults = JSON.parse(await readFile(defaultsPath, 'utf8'));
  const oldConfig = {
    templateSetVersion: defaults.templateSetVersion,
    overrides: { [template.id]: template.text },
  };
  defaults.templateSetVersion += 1;
  await writeFile(defaultsPath, `${JSON.stringify(defaults, null, 2)}\n`);
  await writeFile(path.join(directory, 'prompt-templates.json'), `${JSON.stringify(oldConfig, null, 2)}\n`);

  const result = await loadPromptConfiguration(directory);
  const backupPath = result.notice.match(/备份：(.+)$/)?.[1];

  assert.ok(backupPath, result.notice);
  assert.equal(result.config.templateSetVersion, defaults.templateSetVersion);
  assert.deepEqual(result.config.overrides, {});
  assert.equal(await readFile(backupPath, 'utf8'), `${JSON.stringify(oldConfig, null, 2)}\n`);
});

test('a version-15 config with a Git template override is backed up and reset while defaults upgrade to version 16', async (t) => {
  const directory = await createDirectory(t);
  const template = listPromptTemplates().find(({ id }) => id === 'git.commit');
  const existingTemplate = listPromptTemplates().find(({ id }) => id === 'complete');
  const oldConfig = {
    templateSetVersion: 15,
    overrides: {
      'git.commit': `${template.text}\n旧版本覆盖`,
      complete: `${existingTemplate.text}\n旧版本覆盖`,
    },
  };
  await writeFile(path.join(directory, 'prompt-templates.json'), `${JSON.stringify(oldConfig, null, 2)}\n`);

  const result = await loadPromptConfiguration(directory);
  const backupPath = result.notice?.match(/备份：(.+)$/)?.[1];

  assert.equal(oldConfig.templateSetVersion, 15);
  assert.ok(backupPath, result.notice ?? 'expected version reset notice');
  assert.equal(result.config.templateSetVersion, 16);
  assert.deepEqual(result.config.overrides, {});
  const resetTemplates = new Map(listPromptTemplates(result.config).map((item) => [item.id, item]));
  for (const id of ['git.review', 'git.summary', 'git.commit', 'git.reviewCommit']) {
    assert.ok(resetTemplates.has(id), `reset defaults must include ${id}`);
  }
  assert.equal(resetTemplates.get('git.commit').text, template.text);
  assert.equal(await readFile(backupPath, 'utf8'), `${JSON.stringify(oldConfig, null, 2)}\n`);
});

test('a malformed saved config fails explicitly instead of falling back to defaults', async (t) => {
  const directory = await createDirectory(t);
  await writeFile(path.join(directory, 'prompt-templates.json'), '{not json');

  await assert.rejects(loadPromptConfiguration(directory), /不是有效 JSON/);
});

test('a rejected save leaves the last valid configuration untouched', async (t) => {
  const directory = await createDirectory(t);
  const initial = await loadPromptConfiguration(directory);
  const template = listPromptTemplates(initial.config).find(({ id }) => id === 'newWayfinder');
  await savePromptTemplate(directory, template.id, template.text);
  const filePath = path.join(directory, 'prompt-templates.json');
  const before = await readFile(filePath, 'utf8');

  await assert.rejects(
    savePromptTemplate(directory, template.id, template.text.replace('{repo}', '{missing}')),
    /未知占位符.*missing/,
  );

  assert.equal(await readFile(filePath, 'utf8'), before);
});

test('the HTTP editor previews without side effects and saves only under the extension directory', async (t) => {
  const extensionDirectory = await createDirectory(t);
  const workspaceDirectory = await createDirectory(t);
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory, promptConfigDirectory: extensionDirectory });
  t.after(() => panel.close());
  const stalePanel = await createPanelServer({ dataDirectory: suiteDataDirectory, promptConfigDirectory: extensionDirectory });
  t.after(() => stalePanel.close());

  const catalog = await (await fetch(new URL('/api/prompt-templates', panel.url))).json();
  assert.equal(catalog.filePath, path.resolve(extensionDirectory, 'prompt-templates.json'));
  const template = catalog.items.find(({ id }) => id === 'newWayfinder');
  const customized = template.text.replace('/wayfinder', '/custom-wayfinder');
  const previewResponse = await postPanel(panel, '/api/prompt-templates/preview', {
    id: template.id,
    text: customized,
  });
  const preview = await previewResponse.json();

  assert.equal(previewResponse.status, 200);
  assert.match(preview.text, /^\/custom-wayfinder/);
  await assert.rejects(readFile(path.join(extensionDirectory, 'prompt-templates.json')), { code: 'ENOENT' });

  const selected = await postPanel(panel, '/api/select-root', { root: workspaceDirectory });
  assert.equal(selected.status, 200);
  const saveResponse = await postPanel(panel, '/api/prompt-templates/save', {
    id: template.id,
    text: customized,
  });
  const saved = await saveResponse.json();

  assert.equal(saveResponse.status, 200);
  assert.equal(saved.config.overrides[template.id], customized);
  const refreshedConfig = await (await fetch(new URL('/api/prompt-template-config', stalePanel.url))).json();
  assert.equal(refreshedConfig.config.overrides[template.id], customized);
  const snapshot = await (await fetch(new URL('/api/session', panel.url))).json();
  assert.equal(snapshot.promptTemplates.overrides[template.id], customized);
  assert.equal(await readFile(path.join(extensionDirectory, 'prompt-templates.json'), 'utf8'), `${JSON.stringify({
    templateSetVersion: saved.config.templateSetVersion,
    overrides: saved.config.overrides,
  }, null, 2)}\n`);
  await assert.rejects(readFile(path.join(workspaceDirectory, 'prompt-templates.json')), { code: 'ENOENT' });

  const beforeRejectedSave = await readFile(path.join(extensionDirectory, 'prompt-templates.json'), 'utf8');
  const rejectedSave = await postPanel(panel, '/api/prompt-templates/save', {
    id: template.id,
    text: `${customized}\n{unknown}`,
  });
  assert.equal(rejectedSave.status, 400);
  assert.equal(await readFile(path.join(extensionDirectory, 'prompt-templates.json'), 'utf8'), beforeRejectedSave);

  await panel.close();
  const reloadedPanel = await createPanelServer({ dataDirectory: suiteDataDirectory, promptConfigDirectory: extensionDirectory });
  t.after(() => reloadedPanel.close());
  const reloaded = await (await fetch(new URL('/api/prompt-templates', reloadedPanel.url))).json();
  assert.equal(reloaded.config.overrides[template.id], customized);
  assert.match(buildCopyPrompt('newWayfinder', 'E:\\demo', reloaded.config), /^\/custom-wayfinder/);
});

test('the HTTP Git template catalog previews, validates, saves under the panel data directory and reloads without touching the workspace', async (t) => {
  const dataDirectory = await createDirectory(t, false);
  const workspaceDirectory = await createDirectory(t, false);
  const panel = await createPanelServer({ dataDirectory, env: {} });
  t.after(() => panel.close());
  const configPath = path.join(dataDirectory, 'prompt-templates.json');
  const workspaceConfigPath = path.join(workspaceDirectory, 'prompt-templates.json');

  const catalogResponse = await fetch(new URL('/api/prompt-templates', panel.url));
  const catalog = await catalogResponse.json();
  assert.equal(catalogResponse.status, 200);
  assert.equal(catalog.filePath, path.resolve(configPath));
  assert.equal(catalog.templateSetVersion, 16);
  const templates = new Map(catalog.items.map((item) => [item.id, item]));
  for (const [id, label, text] of [
    ['git.review', '审查当前改动', '请审查下面的改动，按严重程度列出有依据的问题、影响及文件位置。没有发现问题时说明剩余风险。'],
    ['git.summary', '总结当前改动', '请按目的总结下面的改动，列出用户可见的变化、涉及的模块和待确认事项。'],
    ['git.commit', '提交', '请提交下面范围内的改动。如果包含多个独立主题，可以分成多批提交。'],
    ['git.reviewCommit', '审查指定提交', '请审查下面指定提交在项目内的全部变更，按严重程度列出问题、证据和文件位置。不要混入工作区改动。'],
  ]) {
    assert.deepEqual(templates.get(id), { id, label, group: 'Git 动作', text });
    assert.doesNotMatch(text, /\{\{shared:|\bskill\b/i);
  }
  await assert.rejects(readFile(configPath), { code: 'ENOENT' });
  await assert.rejects(readFile(workspaceConfigPath), { code: 'ENOENT' });

  const selected = await postPanel(panel, '/api/select-root', { root: workspaceDirectory });
  assert.equal(selected.status, 200);
  const draft = '自定义 HTTP 审查任务正文。';
  const previewResponse = await postPanel(panel, '/api/prompt-templates/preview', {
    id: 'git.review',
    text: draft,
  });
  const preview = await previewResponse.json();
  assert.equal(previewResponse.status, 200);
  assert.equal(preview.text, [
    draft,
    '',
    '观测工作树：D:/worktrees/example',
    '执行目录：D:/worktrees/example',
    '范围：仅限文件 src/conflict.js 的合并冲突部分',
    '相对路径：src/conflict.js',
    '原路径：src/legacy/conflict.js',
    '存在合并冲突，请重点关注冲突内容。',
    '执行时只读取上述范围的实际内容。若目标失效或范围为空，请说明并停止，不得扩大范围。只读，不修改文件、不提交、不推送、不建票。',
  ].join('\n'));
  await assert.rejects(readFile(configPath), { code: 'ENOENT' });
  await assert.rejects(readFile(workspaceConfigPath), { code: 'ENOENT' });

  for (const [invalid, pattern] of [
    [{ id: 'git.review', text: '' }, /提示词正文不能为空/],
    [{ id: 'git.commit', text: '提交。\n{repo}' }, /当前提示词入口无法提供.*\{repo\}/],
    [{ id: 'git.unknown', text: '任务。' }, /未知提示词模板：git\.unknown/],
  ]) {
    const previewError = await postPanel(panel, '/api/prompt-templates/preview', invalid);
    const previewBody = await previewError.json();
    assert.equal(previewError.status, 400);
    assert.match(previewBody.error, pattern);
    const saveError = await postPanel(panel, '/api/prompt-templates/save', invalid);
    const saveBody = await saveError.json();
    assert.equal(saveError.status, 400);
    assert.match(saveBody.error, pattern);
  }
  await assert.rejects(readFile(configPath), { code: 'ENOENT' });

  const sharedDraft = '自定义 Git 共享片段。';
  const sharedSave = await postPanel(panel, '/api/prompt-templates/save', {
    id: 'shared.firstPrinciples',
    text: sharedDraft,
  });
  assert.equal(sharedSave.status, 200);
  const saveResponse = await postPanel(panel, '/api/prompt-templates/save', {
    id: 'git.review',
    text: '保存后的审查任务。\n{{shared:firstPrinciples}}',
  });
  const saved = await saveResponse.json();
  assert.equal(saveResponse.status, 200);
  assert.equal(saved.config.overrides['git.review'], '保存后的审查任务。\n{{shared:firstPrinciples}}');
  assert.equal(saved.config.overrides['shared.firstPrinciples'], sharedDraft);
  const savedFile = JSON.parse(await readFile(configPath, 'utf8'));
  assert.equal(savedFile.templateSetVersion, 16);
  assert.equal(savedFile.overrides['git.review'], saved.config.overrides['git.review']);
  assert.equal(savedFile.overrides['shared.firstPrinciples'], sharedDraft);
  await assert.rejects(readFile(workspaceConfigPath), { code: 'ENOENT' });

  await panel.close();
  const reloadedPanel = await createPanelServer({ dataDirectory, env: {} });
  t.after(() => reloadedPanel.close());
  const reloadedCatalog = await (await fetch(new URL('/api/prompt-templates', reloadedPanel.url))).json();
  const reloadedReview = reloadedCatalog.items.find(({ id }) => id === 'git.review');
  assert.equal(reloadedReview.text, saved.config.overrides['git.review']);
  const reloadedPreviewResponse = await postPanel(reloadedPanel, '/api/prompt-templates/preview', {
    id: 'git.review',
    text: reloadedReview.text,
  });
  const reloadedPreview = await reloadedPreviewResponse.json();
  assert.equal(reloadedPreviewResponse.status, 200);
  assert.ok(reloadedPreview.text.startsWith(`保存后的审查任务。\n${sharedDraft}\n\n观测工作树：D:/worktrees/example\n`));
  assert.match(reloadedPreview.text, /范围：仅限文件 src\/conflict\.js 的合并冲突部分/);
  assert.doesNotMatch(reloadedPreview.text, /当前项目（票据归属）/);
  assert.equal((await loadPromptConfiguration(dataDirectory, { defaultsDirectory: extensionDirectory })).config.overrides['git.review'],
    saved.config.overrides['git.review']);
  await assert.rejects(readFile(workspaceConfigPath), { code: 'ENOENT' });
});

test('Codex copy expands shared text once per skill and preserves links, paths and dynamic values', async () => {
  const untouched = 'skills/tdd https://x.test/tdd foo/bar /usr/bin /tmp/foo /tdd.md [already](/path) [按 /tdd](url) A/B';
  const config = { ...defaultPromptConfiguration, overrides: {
    newSpec: '/tdd\n{repo}\n{{shared:firstPrinciples}}\n' + untouched,
    'shared.firstPrinciples': '用 /missing 和 /tdd，再用 /missing。',
  } };
  const build = (configuration) => buildCopyPrompt('newSpec', 'D:/demo /tdd', configuration);
  const calls = [];
  const resolve = async (name) => {
    calls.push(name);
    return { reference: name === 'missing' ? '$missing' : '[$tdd](C:/tdd/SKILL.md)' };
  };
  const original = build(config);
  for (let i = 0; i < 2; i++) {
    assert.equal(await buildForClipboard(config, resolve, build),
      '[$tdd](C:/tdd/SKILL.md)\nD:/demo /tdd\n用 $missing 和 $tdd，再用 $missing。\n' + untouched);
  }
  assert.deepEqual(calls, ['tdd', 'missing', 'tdd', 'missing']);
  assert.equal(await buildForClipboard(config, undefined, build), original);
  assert.equal(build(config), original);
});

test('Codex handoff keeps dynamic path text and skips lookup when unavailable', async () => {
  const calls = [];
  const resolve = async (name) => {
    calls.push(name);
    return { reference: '$' + name };
  };
  const prepare = (path) => buildForClipboard(defaultPromptConfiguration, resolve,
    (config) => buildShortcutPrompt('handoff2', { path }, config));
  assert.equal((await prepare('')).text, undefined);
  assert.ok((await prepare('D:/demo /tdd')).text.startsWith('$handoff\nD:/demo /tdd\n'));
  assert.deepEqual(calls, ['handoff']);
});

test('Codex spec execution links implement-spec once without changing the command', async () => {
  const item = { kind: 'spec', relativePath: '.scratch/demo/spec.md', status: 'ready-for-agent',
    ownershipConfirmed: true, progress: { total: 2, done: 0 }, childrenKnown: true };
  const resolve = async (name) => ({ reference: '[$' + name + '](C:/' + name + '/SKILL.md)' });
  const result = await buildForClipboard(defaultPromptConfiguration, resolve,
    (config) => buildActionPrompt(item, config, 'E:/demo'));
  assert.equal(result.command, '/implement-spec');
  assert.ok(result.text.startsWith('[$implement-spec](C:/implement-spec/SKILL.md)\nE:/demo/.scratch/demo/spec.md'));
  assert.equal(result.text.split('[$implement-spec]').length, 2);
  assert.ok(result.text.includes('按 $implement-spec '));
  const map = { ...item, kind: 'map', title: '保留 /tdd', progress: { total: 0, done: 0 } };
  const inspection = await buildForClipboard(defaultPromptConfiguration, resolve,
    (config) => buildActionPrompt(map, config));
  assert.ok(inspection.text.includes(map.title));
});

test('template bodies are bundled as JSON while code keeps stable template keys', async () => {
  const actionMetadata = await readFile(path.join(extensionDirectory, 'action-templates.mjs'), 'utf8');
  const copyMetadata = await readFile(path.join(extensionDirectory, 'prompts.mjs'), 'utf8');
  const defaults = JSON.parse(await readFile(path.join(extensionDirectory, PROMPT_DEFAULTS_FILENAME), 'utf8'));

  assert.match(actionMetadata, /Stable template keys/);
  assert.match(actionMetadata, /template: 'tpl\.implement'/);
  assert.doesNotMatch(actionMetadata, /\btext\s*:/);
  assert.ok(defaults.templates['tpl.implement']);
  assert.ok(defaults.shared.firstPrinciples);
  assert.doesNotMatch(copyMetadata, /按 \/implement 技能实施这张票/);
  assert.doesNotMatch(copyMetadata, /从第一性原理出发/);
  assert.match(defaults.shared.sharedTools, /创建、复用、修改及来源同步分别授权/);
  assert.match(defaults.shared.sharedTools, /reuse: \{ relativePath, expectedDigest \}/);
  assert.match(defaults.shared.sharedTools, /目标已满足要求时可跳过创建/);
  assert.match(defaults.shared.sharedTools, /纯字段.*scanComplete.*nextCursor.*errors.*复列/);
  assert.match(defaults.templates.specExecute, /一个主代理.*ready-for-agent.*未阻塞.*未认领/);
  assert.match(defaults.templates.specExecute, /issue_patch_many.*in-progress.*assignee.*逐票.*派发/);
  assert.match(defaults.templates['tpl.implement'], /子代理不重复认领.*只写本票/);
  const recovery = defaults.shared.sharedTools;
  assert.match(recovery, /原请求.*写入意图.*写前基线/);
  assert.match(recovery, /缺回执不能证明未执行/);
  assert.match(recovery, /正文与评论只统一换行.*空白.*顺序.*标点/);
  assert.match(recovery, /评论须对照基线证明原记录保留.*恰好新增一条作者和内容匹配的记录/);
  assert.match(recovery, /仅有旧同文、总数增加或近义表述不足为证/);
  assert.match(recovery, /基线缺失或新增多条匹配时暂停，不重复追加/);
  assert.match(recovery, /确定未写.*授权.*最新指纹.*依赖/);
  assert.match(recovery, /撤销.*新操作.*另行授权/);
  assert.match(defaults.templates.suggestionReview, /每个来源单独授权.*单独核实/);
});

// 这条断言的是行为而不是注释：模板标识一旦改名，已保存的覆盖项就再也认不回来。
test('a saved override cannot survive a renamed template id', async (t) => {
  const directory = await createDirectory(t);
  const stableId = 'tpl.diagnose';
  const text = listPromptTemplates().find(({ id }) => id === stableId).text;
  await writeFile(
    path.join(directory, 'prompt-templates.json'),
    `${JSON.stringify({ templateSetVersion: defaultPromptConfiguration.templateSetVersion, overrides: { [stableId]: text } }, null, 2)}\n`,
  );
  assert.equal((await loadPromptConfiguration(directory)).config.overrides[stableId], text);

  await writeFile(
    path.join(directory, 'prompt-templates.json'),
    `${JSON.stringify({ templateSetVersion: defaultPromptConfiguration.templateSetVersion, overrides: { 'tpl.renamed': text } }, null, 2)}\n`,
  );
  await assert.rejects(() => loadPromptConfiguration(directory), /未知提示词模板：tpl\.renamed/);
});
