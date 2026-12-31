import { promptSharedSections, promptTemplateText } from './prompt-overrides.mjs';

export const COPY_PROMPT_IDS = Object.freeze([
  'newWayfinder', 'newSpec', 'newBugWayfinder', 'setupRun',
]);

const SHARED_CYCLE_GUARD_LIMIT = 8;

export function expandShared(source, sections = {}) {
  let current = String(source);
  for (let depth = 0; depth < SHARED_CYCLE_GUARD_LIMIT; depth += 1) {
    if (!current.includes('{{shared:')) return current;
    current = current.replace(/\{\{shared:([A-Za-z][A-Za-z0-9]*)\}\}/g, (marker, name) => {
      if (!Object.prototype.hasOwnProperty.call(sections, name)) {
        throw new Error(`提示词缺少公共片段：${name}`);
      }
      return sections[name];
    });
  }
  throw new Error('公共片段互相引用形成环；已停止复制。');
}

function expandRepo(source, root) {
  const repo = String(root).replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').trim();
  if (!repo) throw new Error('当前没有可用于提示词的已确认项目目录。');
  if (!source.includes('{repo}')) throw new Error('提示词缺少仓库占位符。');
  return source.replaceAll('{repo}', () => repo);
}

function assertExpanded(source) {
  if (/\{\{shared:|\{[A-Za-z][A-Za-z0-9]*\}/.test(source)) {
    throw new Error('提示词仍含未展开的公共片段或占位符；已停止复制。');
  }
  return source;
}

export function buildCopyPrompt(kind, root, configuration) {
  if (!COPY_PROMPT_IDS.includes(kind)) {
    throw new Error('未知提示词类型；未复制任何内容。');
  }
  const template = promptTemplateText(configuration, kind);
  return renderCopyPrompt(kind, template, root, configuration);
}

function renderCopyPrompt(kind, template, root, configuration) {
  const shared = promptSharedSections(configuration);
  const source = expandShared(template, shared);
  const text = configuration.transformPromptText?.(source) ?? source;
  if (['newWayfinder', 'newSpec', 'newBugWayfinder'].includes(kind)) {
    if (!root) throw new Error('请先选择或手动输入项目目录，再复制提示词。');
    return assertExpanded(expandRepo(text, root));
  }
  return assertExpanded(text);
}

// 只解析讨论入口的技能引用，预览原文一直到消息末尾都属于材料。
export function buildTemplateDiscussionPrompt(configuration, id, preview) {
  const source = configuration.templateDiscussion;
  if (typeof source !== 'string' || !source.includes('{id}')) {
    throw new Error('内置模板讨论提示词缺失或无效。');
  }
  const instructions = configuration.transformPromptText?.(source) ?? source;
  return instructions.replace('{id}', () => id) + '\n\n' + preview;
}

// items 由面板按清单原序提供，selectedIds 是跨筛选保留的 ID 集合。
export function buildTodoDiscussionPrompt(root, configuration, items, selectedIds) {
  const selected = items.filter(item => selectedIds.has(item.id));
  if (!selected.length) throw new Error('请先选择要讨论的待办。');
  const template = promptTemplateText(configuration, 'newSpec') + '\n\n{{shared:todoDiscussion}}';
  const instructions = renderCopyPrompt('newSpec', template, root, configuration);
  // 在模板和技能引用展开后追加，避免将原始备注中的命令或占位符当作指令处理。
  const materials = selected.map(({ id, title, notes, refs }) => {
    const parts = [`## [${id}] ${title}`];
    if (refs?.length) parts.push(refs.map(ref => `Ref: ${ref}`).join('\n'));
    if (notes) parts.push(`### 备注\n${notes}`);
    return parts.join('\n\n');
  });
  return [instructions, ...materials].join('\n\n');
}

// 只匹配独立的斜杠命令，跳过已有 Markdown 链接，避免修改路径、网址和普通分隔符。
const SKILL_TOKEN = /\[[^\]\n]*\]\([^\n)]*\)|(?:^|(?<=[\s（(「“、，：]))\/([a-z0-9][a-z0-9-]{0,63})(?=$|[\s，。；、：！？）)」”,;!?]|\.(?=\s|$))/gm;

export async function buildForClipboard(configuration, getSkillReference, build) {
  if (!getSkillReference) return build(configuration);

  // 先用原模板确认动作可用，取共享片段展开后、动态值填入前的正文。
  let source;
  const prepared = build({ ...configuration, transformPromptText(text) {
    source = text;
    return text;
  } });
  if (!source) return prepared;

  const seen = new Set();
  let converted = '';
  let offset = 0;
  for (const match of source.matchAll(SKILL_TOKEN)) {
    const name = match[1];
    if (!name) continue;
    converted += source.slice(offset, match.index);
    converted += seen.has(name) ? '$' + name : (await getSkillReference(name)).reference;
    seen.add(name);
    offset = match.index + match[0].length;
  }
  if (!seen.size) return prepared;
  return build({ ...configuration, transformPromptText: () => converted + source.slice(offset) });
}

export const ENTRY_CARD_COPY = Object.freeze({
  title: '这条需求，你现在能说清要做什么吗？',
  explore: {
    title: '探索地图',
    state: '目标大而模糊',
    body: '想清楚了要做什么，没想清楚细节，也没想清楚做到什么程度。',
  },
  implementation: {
    title: '实施地图',
    state: '目标明确清晰',
    body: '要做什么、细节和做到什么程度都想清楚了，还没写成规格。',
  },
});
