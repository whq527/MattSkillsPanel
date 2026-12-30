// 「文档」视图的纯函数：无 DOM、无 Node 依赖，浏览器与测试共用。

export const PRIMARY_VIEWS = Object.freeze(['tasks', 'docs', 'git', 'todos']);

export function createDocsViewState() {
  return {
    root: null,
    status: 'idle', // idle | loading | ready | stale | error
    error: null,
    groups: [],
    truncated: false,
    selectedPath: null,
    filter: '',
    featureFilter: null, // 从「任务」视图跳转带来的特性过滤，独立于文件名过滤
    collapsed: new Set(),
    narrowPreviewOpen: false,
    listScrollTop: 0,
    windowScrollY: 0,
    listRequest: 0,
    readRequest: 0,
  };
}

// 工作区变化后的复位：旧工作区的文档、选中与折叠都不再有意义；在途请求靠序号作废。
export function resetDocsViewState(state) {
  state.root = null;
  state.status = 'idle';
  state.error = null;
  state.groups = [];
  state.truncated = false;
  state.selectedPath = null;
  state.filter = '';
  state.featureFilter = null;
  state.collapsed.clear();
  state.narrowPreviewOpen = false;
  state.listScrollTop = 0;
  state.windowScrollY = 0;
  state.listRequest += 1;
  state.readRequest += 1;
  return state;
}

export function findDocByPath(groups, docPath) {
  for (const group of groups) {
    const doc = group.docs.find((item) => item.path === docPath);
    if (doc) return doc;
  }
  return null;
}

export function docDirectory(docPath) {
  const index = String(docPath).lastIndexOf('/');
  return index < 0 ? '' : docPath.slice(0, index);
}

export function formatDocMtime(mtimeMs) {
  if (typeof mtimeMs !== 'number' || !Number.isFinite(mtimeMs)) return '未知';
  const date = new Date(mtimeMs);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatDocSize(size) {
  if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) return '未知';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KiB`;
  return `${(size / 1024 / 1024).toFixed(2)} MiB`;
}

// 预览一律走现有安全 Markdown 渲染：.yaml 包成代码块；围栏比正文里最长的反引号串再长一档，
// 正文里即便出现 ``` 也不会提前闭合。
export function docPreviewMarkdown(doc, content) {
  if (doc?.kind !== 'yaml') return content;
  const longest = Math.max(0, ...[...String(content).matchAll(/`+/g)].map((match) => match[0].length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}yaml\n${String(content).replace(/\n$/, '')}\n${fence}\n`;
}

export function docsSummaryText(groups, truncated = false) {
  const count = groups.reduce((total, group) => total + group.docs.length, 0);
  if (!count) return '未发现约定位置的项目文档。';
  return `${groups.length} 个分组，共 ${count} 份文档${truncated ? '（已达数量上限，列表不完整）' : ''}`;
}

// 文件名/路径过滤：与「任务」视图的筛选/正文搜索完全隔离，只看相对路径（含文件名）。
// 多个以空白分隔的词需同时命中（不分大小写）；空分组随之隐藏，未过滤时原样返回。
export function filterDocGroups(groups, query) {
  const tokens = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return groups;
  return groups
    .map((group) => ({
      ...group,
      docs: group.docs.filter((doc) => {
        const haystack = String(doc.path).toLowerCase();
        return tokens.every((token) => haystack.includes(token));
      }),
    }))
    .filter((group) => group.docs.length > 0);
}

// 特性过滤：只保留 doc.feature 等于给定特性的文档；空分组隐藏，未设置时原样返回。
export function filterDocsByFeature(groups, feature) {
  if (!feature) return groups;
  return groups
    .map((group) => ({ ...group, docs: group.docs.filter((doc) => doc.feature === feature) }))
    .filter((group) => group.docs.length > 0);
}

// 某特性下的调研文档（按分组与路径顺序）。
export function featureDocs(groups, feature) {
  return filterDocsByFeature(groups, feature).flatMap((group) => group.docs);
}

// 「任务」→「文档」跳转的目标：单份直接打开，多份按特性过滤并打开首份；无文档返回 null。
export function planFeatureDocsJump(groups, feature) {
  const docs = featureDocs(groups, feature);
  if (!docs.length) return null;
  return { openPath: docs[0].path, applyFeatureFilter: docs.length > 1, count: docs.length };
}

export function countDocs(groups) {
  return groups.reduce((total, group) => total + group.docs.length, 0);
}

export function docsFilteredSummaryText(allGroups, shownGroups) {
  const total = countDocs(allGroups);
  const shown = countDocs(shownGroups);
  if (!shown) return `没有文件名或路径匹配的文档（共 ${total} 份）。`;
  return `匹配 ${shown} / ${total} 份文档，${shownGroups.length} 个分组`;
}

// 「复制引用提示词」：只引导 Agent 阅读该文档，不含正文、不预设任务，也不会发送或预填会话。
export function buildDocReferencePrompt(doc, absolutePath) {
  const target = absolutePath || doc.path;
  const lines = [`请先阅读项目文档：${target}`];
  if (absolutePath && doc.path !== absolutePath) lines.push(`（工作区相对路径：${doc.path}）`);
  lines.push('读完后再继续后续工作；该文档仅供参考，请勿修改，除非我明确要求。');
  return lines.join('\n');
}
