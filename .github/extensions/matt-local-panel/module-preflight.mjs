// 诊断期自检：面板加载的所有浏览器端模块必须能被解析，且每个具名 import 都有对应 export。
// client.js 的静态导入一旦缺项，浏览器会在模块求值前就抛出「x is not defined」，
// 表现与「筛选坏了」「列表空了」难以区分；这里把真实原因先打到控制台第一条。
// 只在开发/诊断期保留：定位完成后整份文件与 index.html 里的引用一起删掉。

const MODULES = [
  'http-entry.mjs',
  'panel-host.mjs',
  'http-host-adapter.mjs',
  'client.js',
  'actions.mjs',
  'action-templates.mjs',
  'prompts.mjs',
  'prompt-overrides.mjs',
  'refresh-change.mjs',
  'card-filter.mjs',
  'type-visual.mjs',
  'group-order.mjs',
  'card-search.mjs',
  'card-search-state.mjs',
  'card-search-debounce.mjs',
  'card-search-keyboard.mjs',
  'markdown.mjs',
  'markdown-highlight.mjs',
  'scrollbar-metrics.mjs',
  'tick-rail-state.mjs',
  'tab-instance.mjs',
  'back-to-parent.mjs',
  'docs-view-state.mjs',
  'todo-source-lines.mjs',
  'todo-view-state.mjs',
  'git-view-state.mjs',
  'git-link-view-state.mjs',
  'git-prompt-model.mjs',
  'directory-control.mjs',
  'project-tabs.mjs',
  'notice-state.mjs',
  'filter-menu-position.mjs',
  'list-scroll-anchor.mjs',
];

const IMPORT_RE = /import\s*\{([^}]+)\}\s*from\s*['"]\.\/([\w.-]+)['"]/g;

function exportedNames(source) {
  const names = new Set();
  for (const match of source.matchAll(/export\s+(?:async\s+)?(?:function|const|let|class|var)\s+([A-Za-z_$][\w$]*)/g)) {
    names.add(match[1]);
  }
  for (const match of source.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (name) names.add(name);
    }
  }
  return names;
}

async function loadModule(name) {
  const response = await fetch(`/${name}`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${name} 返回 ${response.status}`);
  return response.text();
}

export async function preflight() {
  const sources = new Map();
  for (const name of MODULES) {
    try {
      sources.set(name, await loadModule(name));
    } catch (error) {
      console.error(`[mlp-diag] 模块不可用：${error.message}`);
    }
  }
  for (const [name, source] of sources) {
    // 浏览器已经会拒绝语法错误；这里只核对具名导入，缺项才是「is not defined」的直接原因。
    for (const match of source.matchAll(IMPORT_RE)) {
      const target = match[2];
      const targetSource = sources.get(target);
      if (!targetSource) {
        console.error(`[mlp-diag] ${name} 依赖 ${target}，但该模块未成功加载`);
        continue;
      }
      const available = exportedNames(targetSource);
      const missing = match[1]
        .split(',')
        .map((part) => part.trim().split(/\s+as\s+/)[0]?.trim())
        .filter((imported) => imported && !available.has(imported));
      if (missing.length) console.error(`[mlp-diag] ${name} 从 ${target} 引入的 ${missing.join(', ')} 没有对应导出`);
    }
  }
  console.info(`[mlp-diag] 自检完成：${sources.size}/${MODULES.length} 个模块可加载`);
}

// 浏览器里加载即自检；Node 测试直接调用导出的 preflight()，避免相对 URL 的 fetch 噪音。
if (typeof window !== 'undefined') void preflight();
