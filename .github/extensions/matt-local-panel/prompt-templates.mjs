import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  CONTAINER_TEMPLATES, GIT_TEMPLATES, OTHER_TEMPLATES, SHORTCUT_TEMPLATES, TICKET_TEMPLATES,
} from './action-templates.mjs';
import { buildGitPromptPreview } from './git-prompt-model.mjs';
import { expandShared, COPY_PROMPT_IDS } from './prompts.mjs';
import { promptSharedSections, promptTemplateText } from './prompt-overrides.mjs';

export const PROMPT_CONFIGURATION_FILENAME = 'prompt-templates.json';
export const PROMPT_DEFAULTS_FILENAME = 'prompt-templates.defaults.json';

const ALLOWED_PLACEHOLDERS = new Set([
  'repo', 'url', 'total', 'closed', 'n', 'title', 'subIssue', 'ts', 'path', 'findings',
]);
const COPY_LABELS = Object.freeze({
  newWayfinder: '新增需求 · 探索地图',
  newSpec: '新增需求 · 实施地图',
  newBugWayfinder: '新增 Bug',
  setupRun: '初始化项目',
});
const ACTION_LABELS = Object.freeze({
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
const CONTAINER_LABELS = Object.freeze({
  specSupplement: '补充规格并建票',
  specSplit: '拆分规格',
  specExecute: '执行规格',
  mapInspect: '检查探索地图',
  mapExecute: '推进探索地图',
  complete: '收口（规格 / 探索地图）',
  mapToSpec: '转规格（探索地图）',
});
const SHORTCUT_LABELS = Object.freeze({
  handoff1: '交接（写交接文档）',
  handoff2: '交接（读交接文档）',
  fixate: '沉淀',
  suggestionReview: '建议盘点',
  plainReply: '大白话解释',
  explainAndRecord: '大白话解释并记录到票面',
  recordReplies: '记录对话到票面',
  checkup: '体检',
});
const GIT_LABELS = Object.freeze({
  review: '审查当前改动',
  summary: '总结当前改动',
  commit: '提交',
  reviewCommit: '审查指定提交',
});
const GIT_TEMPLATE_IDS = new Set(Object.values(GIT_TEMPLATES).map(({ template }) => template));
const COPY_RUNTIME_PARAMETERS = Object.freeze({
  newWayfinder: ['repo'],
  newSpec: ['repo'],
  newBugWayfinder: ['repo'],
});
const CONTAINER_RUNTIME_PARAMETERS = Object.freeze({
  mapInspect: ['url', 'total', 'closed', 'n', 'title', 'subIssue'],
  mapToSpec: ['url'],
});

const BASE_DEFINITIONS = [
  ...COPY_PROMPT_IDS.map((id) => ({
    id,
    label: COPY_LABELS[id],
    group: '独立入口',
    runtimeParameters: COPY_RUNTIME_PARAMETERS[id] || [],
  })),
  ...Object.entries(TICKET_TEMPLATES).map(([kind, template]) => ({
    id: template.template,
    label: ACTION_LABELS[kind],
    group: '卡片动作',
    runtimeParameters: kind === 'triage' ? ['url', 'findings'] : ['url'],
  })),
  ...Object.entries(CONTAINER_TEMPLATES).map(([kind, template]) => ({
    id: template.template,
    label: CONTAINER_LABELS[kind],
    group: '父级动作',
    runtimeParameters: CONTAINER_RUNTIME_PARAMETERS[kind] || ['url', 'total', 'closed'],
  })),
  ...Object.entries(SHORTCUT_TEMPLATES).map(([kind, template]) => ({
    id: template.template,
    label: SHORTCUT_LABELS[kind],
    group: '独立快捷入口',
    runtimeParameters: kind === 'handoff1' ? ['ts'] : ['path'],
  })),
  ...Object.entries(OTHER_TEMPLATES).map(([kind, template]) => ({
    id: template.template,
    label: SHORTCUT_LABELS[kind],
    group: '独立快捷入口',
    runtimeParameters: [],
  })),
  ...Object.entries(GIT_TEMPLATES).map(([kind, template]) => ({
    id: template.template,
    label: GIT_LABELS[kind],
    group: 'Git 动作',
    runtimeParameters: [],
  })),
];
const saveQueues = new Map();
// 同版本旧覆盖可能早于这些片段，仍允许原样加载和编辑。
const OPTIONAL_SHARED_SECTIONS = new Set([
  'requirementChanges', 'followUpSuggestions', 'projectContext', 'implementationBaseline', 'executionRecord',
]);

function definitionsFor(configuration) {
  const sections = configuration?.shared;
  if (!sections || typeof sections !== 'object' || Array.isArray(sections)) {
    throw new Error('默认提示词数据缺少共享片段。');
  }
  return [
    ...BASE_DEFINITIONS,
    ...Object.keys(sections).map((name) => ({
      id: `shared.${name}`,
      label: name,
      group: '共享片段',
      shared: true,
    })),
  ];
}

function sharedReferences(text) {
  return [...text.matchAll(/\{\{shared:([A-Za-z][A-Za-z0-9]*)\}\}/g)].map((match) => match[1]);
}

function placeholderReferences(text) {
  return [...text.matchAll(/\{([A-Za-z][A-Za-z0-9]*)\}/g)].map((match) => match[1]);
}

function sharesSection(text, target, sections, visited = new Set()) {
  for (const name of sharedReferences(text)) {
    if (name === target) return true;
    if (visited.has(name) || !Object.hasOwn(sections, name)) continue;
    visited.add(name);
    if (sharesSection(sections[name], target, sections, visited)) return true;
  }
  return false;
}

function sharedConsumers(definitions, configuration, sectionName, sections) {
  const consumers = definitions.filter((entry) => !entry.shared
    && sharesSection(promptTemplateText(configuration, entry.id), sectionName, sections));
  // 待办入口在模板外拼接规则，既有 newSpec 覆盖无需增加占位符。
  if (sharesSection('{{shared:todoDiscussion}}', sectionName, sections)) {
    consumers.push({ label: '待办 · 复制讨论提示词', runtimeParameters: ['repo'] });
  }
  return consumers;
}

function supportedParameters(definition, configuration, sections) {
  if (!definition.shared) return new Set(definition.runtimeParameters);
  const sectionName = definition.id.slice('shared.'.length);
  const consumers = sharedConsumers(definitionsFor(configuration), configuration, sectionName, sections);
  if (!consumers.length) return new Set();
  return consumers.slice(1).reduce(
    (supported, entry) => new Set([...supported].filter((name) => entry.runtimeParameters.includes(name))),
    new Set(consumers[0].runtimeParameters),
  );
}

function defaultTemplateText(configuration, id) {
  const text = id.startsWith('shared.')
    ? configuration.shared[id.slice('shared.'.length)]
    : configuration.templates[id];
  if (typeof text !== 'string') throw new Error(`默认提示词数据缺少有效正文：${id}`);
  return text;
}

export function listPromptTemplates(configuration) {
  const definitions = definitionsFor(configuration);
  const sharedSections = promptSharedSections(configuration);
  return definitions.map(({ id, label, group, shared }) => ({
    id,
    label,
    group,
    text: promptTemplateText(configuration, id),
    ...(shared ? {
      usedBy: sharedConsumers(definitions, configuration, id.slice('shared.'.length), sharedSections)
        .map((entry) => entry.label),
    } : {}),
  }));
}

export function validatePromptTemplate(id, text, configuration) {
  const definition = definitionsFor(configuration).find((entry) => entry.id === id);
  if (!definition) throw new Error(`未知提示词模板：${id}`);
  if (typeof text !== 'string' || !text.trim()) throw new Error('提示词正文不能为空。');

  const placeholders = placeholderReferences(text);
  const unknownPlaceholders = [...new Set(placeholders)]
    .filter((name) => !ALLOWED_PLACEHOLDERS.has(name));
  if (unknownPlaceholders.length) {
    throw new Error(`包含未知占位符：${unknownPlaceholders.map((name) => `{${name}}`).join('、')}`);
  }

  const sharedSections = promptSharedSections(configuration);
  const unknownSections = [...new Set(sharedReferences(text))]
    .filter((name) => !Object.hasOwn(sharedSections, name));
  if (unknownSections.length) {
    throw new Error(`引用未知共享片段：${unknownSections.join('、')}`);
  }

  const supported = supportedParameters(definition, configuration, sharedSections);
  const unsupportedPlaceholders = [...new Set(placeholders)]
    .filter((name) => !supported.has(name));
  if (unsupportedPlaceholders.length) {
    const reason = definition.shared ? '不适用于所有引用入口' : '当前提示词入口无法提供';
    throw new Error(`占位符${reason}：${unsupportedPlaceholders.map((name) => `{${name}}`).join('、')}`);
  }

  const requiredPlaceholders = [...new Set(placeholderReferences(defaultTemplateText(configuration, id)))];
  const missingPlaceholders = requiredPlaceholders.filter((name) => !placeholders.includes(name));
  if (missingPlaceholders.length) {
    throw new Error(`缺少必需占位符：${missingPlaceholders.map((name) => `{${name}}`).join('、')}`);
  }

  const sectionsInText = sharedReferences(text);
  const requiredSections = [...new Set(sharedReferences(defaultTemplateText(configuration, id)))];
  const missingSections = requiredSections.filter((name) =>
    !OPTIONAL_SHARED_SECTIONS.has(name) && !sectionsInText.includes(name));
  if (missingSections.length) {
    throw new Error(`缺少必需共享片段：${missingSections.join('、')}`);
  }

  expandShared(text, sharedSections);
  return true;
}

function validateConfiguration(configuration) {
  if (!configuration || typeof configuration !== 'object' || Array.isArray(configuration)
    || !Number.isSafeInteger(configuration.templateSetVersion) || configuration.templateSetVersion < 0
    || !configuration.overrides || typeof configuration.overrides !== 'object'
    || Array.isArray(configuration.overrides)) {
    throw new Error('提示词模板配置格式无效；未加载任何自定义模板。');
  }
  for (const [id, text] of Object.entries(configuration.overrides)) {
    validatePromptTemplate(id, text, configuration);
  }
  return configuration;
}

function validateDefaultTemplates(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)
    || !Number.isSafeInteger(data.templateSetVersion) || data.templateSetVersion < 0
    || !data.templates || typeof data.templates !== 'object' || Array.isArray(data.templates)
    || !data.shared || typeof data.shared !== 'object' || Array.isArray(data.shared)) {
    throw new Error('默认提示词数据格式无效。');
  }

  const expected = new Set(BASE_DEFINITIONS.map(({ id }) => id));
  const actual = Object.keys(data.templates);
  const missing = [...expected].filter((id) => !Object.hasOwn(data.templates, id));
  const unknown = actual.filter((id) => !expected.has(id));
  if (missing.length || unknown.length) {
    throw new Error(`默认提示词数据标识不匹配；缺少：${missing.join('、') || '无'}；多余：${unknown.join('、') || '无'}。`);
  }
  const invalidSharedNames = Object.keys(data.shared)
    .filter((name) => !/^[A-Za-z][A-Za-z0-9]*$/.test(name));
  if (invalidSharedNames.length) {
    throw new Error(`默认提示词数据包含无效共享片段标识：${invalidSharedNames.join('、')}。`);
  }
  if (!Object.keys(data.shared).length
    || Object.entries(data.templates).some(([, text]) => typeof text !== 'string' || !text.trim())
    || Object.entries(data.shared).some(([, text]) => typeof text !== 'string' || !text.trim())) {
    throw new Error('默认提示词数据包含空白或非文本正文。');
  }

  const configuration = {
    templateSetVersion: data.templateSetVersion,
    templateDiscussion: data.templateDiscussion,
    templates: data.templates,
    shared: data.shared,
    overrides: {},
  };
  for (const [id, text] of Object.entries(data.templates)) {
    validatePromptTemplate(id, text, configuration);
  }
  for (const [name, text] of Object.entries(data.shared)) {
    validatePromptTemplate(`shared.${name}`, text, configuration);
  }
  return configuration;
}

async function loadDefaultTemplates(directory) {
  const filePath = path.join(directory, PROMPT_DEFAULTS_FILENAME);
  let contents;
  try {
    contents = await readFile(filePath, 'utf8');
  } catch (error) {
    throw new Error(`读取默认提示词数据失败（${filePath}）：${error.message}`, { cause: error });
  }

  let parsed;
  try {
    parsed = JSON.parse(contents);
  } catch (error) {
    throw new Error(`默认提示词数据不是有效 JSON：${error.message}`, { cause: error });
  }
  return validateDefaultTemplates(parsed);
}

function makeDefaultConfiguration(defaults) {
  return { ...defaults, overrides: {} };
}

function configurationPath(directory) {
  return path.join(directory, PROMPT_CONFIGURATION_FILENAME);
}

async function writeConfiguration(directory, configuration) {
  await mkdir(directory, { recursive: true });
  const target = configurationPath(directory);
  const temporary = path.join(directory, `.prompt-templates-${process.pid}-${randomUUID()}.tmp`);
  const contents = `${JSON.stringify({
    templateSetVersion: configuration.templateSetVersion,
    overrides: configuration.overrides,
  }, null, 2)}\n`;
  try {
    await writeFile(temporary, contents, { flag: 'wx' });
    await rename(temporary, target);
  } catch (error) {
    try {
      await rm(temporary, { force: true });
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], `保存提示词模板配置失败，且无法清理临时文件：${temporary}`);
    }
    throw new Error(`保存提示词模板配置失败；原配置保持不变：${error.message}`, { cause: error });
  }
}

async function makeBackup(directory) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const source = configurationPath(directory);
  for (let suffix = 0; ; suffix += 1) {
    const backup = path.join(directory, `prompt-templates.backup-${stamp}${suffix ? `-${suffix}` : ''}.json`);
    try {
      await copyFile(source, backup, fsConstants.COPYFILE_EXCL);
      return backup;
    } catch (error) {
      if (error.code !== 'EEXIST') throw new Error(`备份旧提示词配置失败；原配置保持不变：${error.message}`, { cause: error });
    }
  }
}

export async function loadPromptConfiguration(directory, { defaultsDirectory = directory } = {}) {
  const defaults = await loadDefaultTemplates(defaultsDirectory);
  const filePath = configurationPath(directory);
  let contents;
  try {
    contents = await readFile(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { config: makeDefaultConfiguration(defaults), notice: null };
    throw new Error(`读取提示词模板配置失败：${error.message}`, { cause: error });
  }

  let parsed;
  try {
    parsed = JSON.parse(contents);
  } catch (error) {
    throw new Error(`提示词模板配置不是有效 JSON：${error.message}`, { cause: error });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
    || !Number.isSafeInteger(parsed.templateSetVersion) || parsed.templateSetVersion < 0
    || !parsed.overrides || typeof parsed.overrides !== 'object' || Array.isArray(parsed.overrides)) {
    throw new Error('提示词模板配置格式无效；未加载任何自定义模板。');
  }

  if (parsed.templateSetVersion !== defaults.templateSetVersion) {
    const backup = await makeBackup(directory);
    const config = makeDefaultConfiguration(defaults);
    try {
      await writeConfiguration(directory, config);
    } catch (error) {
      throw new Error(`自动重置提示词配置失败；旧配置备份位于 ${backup}。${error.message}`, { cause: error });
    }
    return {
      config,
      notice: `内置提示词模板集已更新；旧配置已重置，备份：${backup}`,
    };
  }

  const config = { ...defaults, overrides: parsed.overrides };
  try {
    validateConfiguration(config);
  } catch (error) {
    throw new Error(`提示词模板配置无效：${error.message}`, { cause: error });
  }
  return { config, notice: null };
}

export function previewPromptTemplate(id, text, configuration) {
  validatePromptTemplate(id, text, configuration);
  const previewConfiguration = {
    ...configuration,
    overrides: { ...configuration.overrides, [id]: text },
  };
  if (GIT_TEMPLATE_IDS.has(id)) {
    return buildGitPromptPreview(id, previewConfiguration);
  }
  const expanded = expandShared(
    promptTemplateText(previewConfiguration, id),
    promptSharedSections(previewConfiguration),
  );
  const sampleValues = {
    repo: 'C:\\example\\project',
    url: id === 'mapToSpec'
      ? 'C:/example/project/.scratch/example/map.md'
      : 'C:/example/project/.scratch/example/issues/01-example.md',
    total: '3',
    closed: '1',
    n: '01',
    title: '示例探索地图',
    subIssue: 'Type: task',
    ts: '20261124-100000-000',
    path: '.scratch/handoff/20261124-100000-000-example.md',
    findings: '- 缺少可识别的 Type，无法确定归属父对象。',
  };
  return expanded.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (marker, name) => {
    if (!Object.hasOwn(sampleValues, name)) throw new Error(`预览遇到未知占位符：{${name}}`);
    return sampleValues[name];
  });
}

export function savePromptTemplate(directory, id, text, { defaultsDirectory = directory } = {}) {
  const key = path.resolve(directory);
  const previous = saveQueues.get(key) || Promise.resolve();
  const current = previous.catch(() => {}).then(async () => {
    const stored = await loadPromptConfiguration(directory, { defaultsDirectory });
    if (stored.notice) {
      throw new Error(`模板配置已自动重置，请重新加载后再保存。${stored.notice}`);
    }
    const next = {
      ...stored.config,
      overrides: { ...stored.config.overrides, [id]: text },
    };
    validateConfiguration(next);
    await writeConfiguration(directory, next);
    return next;
  });
  saveQueues.set(key, current);
  return current.finally(() => {
    if (saveQueues.get(key) === current) saveQueues.delete(key);
  });
}
