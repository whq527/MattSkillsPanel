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

function buildRepositoryPrompt(template, root, shared) {
  if (!root) throw new Error('请先选择或手动输入项目目录，再复制提示词。');
  return assertExpanded(expandRepo(expandShared(template, shared), root));
}

export function buildCopyPrompt(kind, root, configuration) {
  if (!COPY_PROMPT_IDS.includes(kind)) {
    throw new Error('未知提示词类型；未复制任何内容。');
  }
  const template = promptTemplateText(configuration, kind);
  const shared = promptSharedSections(configuration);
  if (['newWayfinder', 'newSpec', 'newBugWayfinder'].includes(kind)) {
    return buildRepositoryPrompt(template, root, shared);
  }
  return assertExpanded(expandShared(template, shared));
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
