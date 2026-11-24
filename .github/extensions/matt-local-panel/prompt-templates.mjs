import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { copyFile, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  CONTAINER_TEMPLATES, EXTRA_SHARED, OTHER_TEMPLATES, SHORTCUT_TEMPLATES, TICKET_TEMPLATES,
} from './action-templates.mjs';
import { expandShared, SHARED_SECTIONS, COPY_PROMPT_TEMPLATES } from './prompts.mjs';
import { promptSharedSections, promptTemplateText } from './prompt-overrides.mjs';

// Bump only when bundled prompt templates or shared sections change.
export const PROMPT_TEMPLATE_SET_VERSION = 1;
export const PROMPT_CONFIGURATION_FILENAME = 'prompt-templates.json';

const SHARED_TEMPLATES = Object.freeze({ ...SHARED_SECTIONS, ...EXTRA_SHARED });
const ALLOWED_PLACEHOLDERS = new Set([
  'repo', 'url', 'total', 'closed', 'n', 'title', 'subIssue', 'ts', 'path',
]);
const COPY_RUNTIME_PARAMETERS = Object.freeze({
  newWayfinder: ['repo'],
  newSpec: ['repo'],
  newBugWayfinder: ['repo'],
});

const ACTION_LABELS = Object.freeze({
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

const CONTAINER_LABELS = Object.freeze({
  specSplit: '拆分规格',
  specExecute: '执行规格',
  specComplete: '完成规格',
  mapInspect: '检查探索地图',
  mapExecute: '推进探索地图',
  complete: '完成探索地图',
});

const SHORTCUT_LABELS = Object.freeze({
  handoff1: '交接（写交接文档）',
  handoff2: '交接（读交接文档）',
  fixate: '沉淀',
});

const definitions = [
  ...Object.entries(COPY_PROMPT_TEMPLATES).map(([id, text]) => ({
    id,
    label: ({
      newWayfinder: '新增需求 · 探索地图',
      newSpec: '新增需求 · 实施地图',
      newBugWayfinder: '新增 Bug',
      setupRun: '初始化项目',
    })[id],
    group: '独立入口',
    text,
    runtimeParameters: COPY_RUNTIME_PARAMETERS[id] || [],
  })),
  ...Object.entries(TICKET_TEMPLATES).map(([kind, template]) => ({
    id: template.template,
    label: ACTION_LABELS[kind],
    group: '卡片动作',
    text: template.text,
    runtimeParameters: ['url'],
  })),
  ...Object.entries(CONTAINER_TEMPLATES).map(([kind, template]) => ({
    id: template.template,
    label: CONTAINER_LABELS[kind],
    group: '父级动作',
    text: template.text,
    runtimeParameters: kind === 'mapInspect'
      ? ['url', 'total', 'closed', 'n', 'title', 'subIssue']
      : ['url', 'total', 'closed'],
  })),
  ...Object.entries(SHORTCUT_TEMPLATES).map(([kind, template]) => ({
    id: template.template,
    label: SHORTCUT_LABELS[kind],
    group: '独立快捷入口',
    text: template.text,
    runtimeParameters: kind === 'handoff1' ? ['ts'] : ['path'],
  })),
  ...Object.entries(OTHER_TEMPLATES).map(([kind, template]) => ({
    id: template.template,
    label: SHORTCUT_LABELS[kind],
    group: '独立快捷入口',
    text: template.text,
    runtimeParameters: [],
  })),
  ...Object.entries(SHARED_TEMPLATES).map(([name, text]) => ({
    id: `shared.${name}`,
    label: name,
    group: '共享片段',
    text,
    shared: true,
  })),
];

const definitionsById = new Map(definitions.map((definition) => [definition.id, definition]));
const saveQueues = new Map();

function sharedReferences(text) {
  return [...text.matchAll(/\{\{shared:([A-Za-z][A-Za-z0-9]*)\}\}/g)].map((match) => match[1]);
}

function placeholderReferences(text) {
  return [...text.matchAll(/\{([A-Za-z][A-Za-z0-9]*)\}/g)].map((match) => match[1]);
}

function sharesSection(text, target, sections = SHARED_TEMPLATES, visited = new Set()) {
  for (const name of sharedReferences(text)) {
    if (name === target) return true;
    if (visited.has(name) || !Object.hasOwn(sections, name)) continue;
    visited.add(name);
    if (sharesSection(sections[name], target, sections, visited)) return true;
  }
  return false;
}

function makeDefaultConfiguration() {
  return { templateSetVersion: PROMPT_TEMPLATE_SET_VERSION, overrides: {} };
}

function supportedParameters(definition, configuration, sections) {
  if (!definition.shared) return new Set(definition.runtimeParameters);
  const sectionName = definition.id.slice('shared.'.length);
  const consumers = definitions.filter((entry) => !entry.shared
    && sharesSection(promptTemplateText(configuration, entry.id, entry.text), sectionName, sections));
  if (!consumers.length) return new Set();
  return consumers.slice(1).reduce(
    (supported, entry) => new Set([...supported].filter((name) => entry.runtimeParameters.includes(name))),
    new Set(consumers[0].runtimeParameters),
  );
}

export function listPromptTemplates(configuration = makeDefaultConfiguration()) {
  const sharedSections = promptSharedSections(configuration, SHARED_TEMPLATES);
  return definitions.map(({ id, label, group, text, shared }) => ({
    id,
    label,
    group,
    text: promptTemplateText(configuration, id, text),
    ...(shared ? {
      usedBy: definitions
        .filter((entry) => !entry.shared && sharesSection(
          promptTemplateText(configuration, entry.id, entry.text),
          id.slice('shared.'.length),
          sharedSections,
        ))
        .map((entry) => entry.label),
    } : {}),
  }));
}

export function validatePromptTemplate(id, text, configuration = makeDefaultConfiguration()) {
  const definition = definitionsById.get(id);
  if (!definition) throw new Error(`未知提示词模板：${id}`);
  if (typeof text !== 'string' || !text.trim()) throw new Error('提示词正文不能为空。');

  const placeholders = placeholderReferences(text);
  const unknownPlaceholders = [...new Set(placeholders)]
    .filter((name) => !ALLOWED_PLACEHOLDERS.has(name));
  if (unknownPlaceholders.length) {
    throw new Error(`包含未知占位符：${unknownPlaceholders.map((name) => `{${name}}`).join('、')}`);
  }

  const unknownSections = [...new Set(sharedReferences(text))]
    .filter((name) => !Object.hasOwn(SHARED_TEMPLATES, name));
  if (unknownSections.length) {
    throw new Error(`引用未知共享片段：${unknownSections.join('、')}`);
  }

  const supported = supportedParameters(definition, configuration, promptSharedSections(configuration, SHARED_TEMPLATES));
  const unsupportedPlaceholders = [...new Set(placeholders)]
    .filter((name) => !supported.has(name));
  if (unsupportedPlaceholders.length) {
    const reason = definition.shared ? '不适用于所有引用入口' : '当前提示词入口无法提供';
    throw new Error(`占位符${reason}：${unsupportedPlaceholders.map((name) => `{${name}}`).join('、')}`);
  }

  const requiredPlaceholders = [...new Set(placeholderReferences(definition.text))];
  const missingPlaceholders = requiredPlaceholders.filter((name) => !placeholders.includes(name));
  if (missingPlaceholders.length) {
    throw new Error(`缺少必需占位符：${missingPlaceholders.map((name) => `{${name}}`).join('、')}`);
  }

  const sectionsInText = sharedReferences(text);
  const requiredSections = [...new Set(sharedReferences(definition.text))];
  const missingSections = requiredSections.filter((name) => !sectionsInText.includes(name));
  if (missingSections.length) {
    throw new Error(`缺少必需共享片段：${missingSections.join('、')}`);
  }

  const shared = promptSharedSections(configuration, SHARED_TEMPLATES);
  expandShared(text, shared);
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

export function previewPromptTemplate(id, text, configuration = makeDefaultConfiguration()) {
  validatePromptTemplate(id, text, configuration);
  const previewConfiguration = {
    ...configuration,
    overrides: { ...configuration.overrides, [id]: text },
  };
  const definition = definitionsById.get(id);
  const source = promptTemplateText(previewConfiguration, id, definition.text);
  const shared = promptSharedSections(previewConfiguration, SHARED_TEMPLATES);
  const expanded = expandShared(source, shared);
  const sampleValues = {
    repo: 'C:\\example\\project',
    url: '.scratch/example/issues/01-example.md',
    total: '3',
    closed: '1',
    n: '01',
    title: '示例探索地图',
    subIssue: 'Type: task',
    ts: '20261124-100000-000',
    path: '.scratch/handoff/20261124-100000-000-example.md',
  };
  return expanded.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (marker, name) => {
    if (!Object.hasOwn(sampleValues, name)) throw new Error(`预览遇到未知占位符：{${name}}`);
    return sampleValues[name];
  });
}

function configurationPath(directory) {
  return path.join(directory, PROMPT_CONFIGURATION_FILENAME);
}

async function writeConfiguration(directory, configuration) {
  const target = configurationPath(directory);
  const temporary = path.join(directory, `.prompt-templates-${process.pid}-${randomUUID()}.tmp`);
  const contents = `${JSON.stringify(configuration, null, 2)}\n`;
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

export async function loadPromptConfiguration(directory) {
  const filePath = configurationPath(directory);
  let contents;
  try {
    contents = await readFile(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { config: makeDefaultConfiguration(), notice: null };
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

  if (parsed.templateSetVersion !== PROMPT_TEMPLATE_SET_VERSION) {
    const backup = await makeBackup(directory);
    const config = makeDefaultConfiguration();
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

  try {
    validateConfiguration(parsed);
  } catch (error) {
    throw new Error(`提示词模板配置无效：${error.message}`, { cause: error });
  }
  return { config: parsed, notice: null };
}

export function savePromptTemplate(directory, id, text) {
  const key = path.resolve(directory);
  const previous = saveQueues.get(key) || Promise.resolve();
  const current = previous.catch(() => {}).then(async () => {
    const stored = await loadPromptConfiguration(directory);
    if (stored.notice) {
      throw new Error(`模板配置已自动重置，请重新加载后再保存。${stored.notice}`);
    }
    const next = {
      templateSetVersion: PROMPT_TEMPLATE_SET_VERSION,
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
