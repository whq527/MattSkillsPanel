import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { createPanelServer } from '../server.mjs';

// 测试数据目录固定在系统临时目录（os.tmpdir() 读取 TEMP）下，
// 套件结束即删除，绝不写进扩展安装目录。
const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-suite-data-'));
after(() => rm(suiteDataDirectory, { recursive: true, force: true }));

async function createWorkspace(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'matt-local-panel-search-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function createPanel(t) {
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  return panel;
}

async function post(panel, endpoint, body = {}) {
  const origin = new URL(panel.url).origin;
  return fetch(`${origin}${endpoint}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function writeFeature(root, feature, spec, tickets) {
  const dir = path.join(root, '.scratch', feature);
  await mkdir(path.join(dir, 'issues'), { recursive: true });
  await writeFile(path.join(dir, 'spec.md'), spec);
  for (const [name, markdown] of Object.entries(tickets)) {
    await writeFile(path.join(dir, 'issues', name), markdown);
  }
}

test('search returns per-id hit counts, a library total and unreadable count without any body text', async (t) => {
  const root = await createWorkspace(t);
  await writeFeature(root, 'demo', '# Demo\n\n规格正文里也写着关键词\n', {
    '01-first.md': '# First\n\nType: task\nStatus: ready-for-agent\n\n关键词一次\n',
    '02-second.md': '# Second\n\nType: task\nStatus: ready-for-agent\n\n关键词一次，关键词两次\n',
  });
  await writeFile(
    path.join(root, '.scratch', 'demo', 'issues', '03-big.md'),
    '# Big\n\nType: task\nStatus: ready-for-agent\n\n' + '关键词'.repeat(400_000),
  );

  const panel = await createPanel(t);
  const selected = await (await post(panel, '/api/select-root', { root })).json();
  const first = selected.tickets.find((item) => item.ticketNumber === '01');
  const second = selected.tickets.find((item) => item.ticketNumber === '02');
  const spec = selected.parents.find((item) => item.kind === 'spec');

  const whole = await post(panel, '/api/search', { text: '关键词' });
  assert.equal(whole.status, 200);
  const raw = await whole.text();
  const body = JSON.parse(raw);
  assert.equal(body.hits[first.id], 1);
  assert.equal(body.hits[second.id], 2);
  assert.equal(body.hits[spec.id], 1);
  // 全库命中：三张可读卡片都算上，超限那张不可读、不参与。
  assert.equal(body.totalHits, 4);
  assert.equal(body.unreadable, 1);
  // 只下发数值：响应里不能出现任何正文片段、偏移或 markdown 字段。
  assert.doesNotMatch(raw, /关键词一次/);
  assert.doesNotMatch(raw, /markdown|snippet|offset|excerpt/i);

  const scoped = await (await post(panel, '/api/search', { text: '关键词', ids: [first.id] })).json();
  assert.deepEqual(scoped.hits, { [first.id]: 1 });
  // 目标集合只收窄逐 id 命中；全库命中与不可读计数仍按整个快照统计。
  assert.equal(scoped.totalHits, 4);
  assert.equal(scoped.unreadable, 1);

  const none = await (await post(panel, '/api/search', { text: '不存在的词' })).json();
  assert.deepEqual(none.hits, {});
  assert.equal(none.totalHits, 0);
});

test('search rejects cross-origin requests and oversized bodies like every other endpoint', async (t) => {
  const root = await createWorkspace(t);
  await writeFeature(root, 'demo', '# Demo\n', {});

  const panel = await createPanel(t);
  await post(panel, '/api/select-root', { root });
  const origin = new URL(panel.url).origin;

  const foreign = await fetch(`${origin}/api/search`, {
    method: 'POST',
    headers: { origin: 'http://evil.example', 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'a' }),
  });
  assert.equal(foreign.status, 403);

  const oversized = await fetch(`${origin}/api/search`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'x'.repeat(17 * 1024) }),
  });
  assert.equal(oversized.status, 413);

  // 服务端重启后索引即失效：快照不可信时必须 409，而不是拿空结果冒充「没有命中」。
  const invalid = await post(panel, '/api/search', { text: 42 });
  assert.equal(invalid.status, 400);
});

test('search answers 409 when no snapshot is loaded', async (t) => {
  const root = await createWorkspace(t);
  const panel = await createPanel(t);
  const response = await post(panel, '/api/search', { text: 'x' });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /工作区/);
  assert.ok(root);
});

test('search ignores virtual parents that have no file of their own', async (t) => {
  const root = await createWorkspace(t);
  await writeFeature(root, 'demo', '# Demo\n', {
    '01-orphan.md': '# Orphan\n\nType: research\nStatus: ready-for-agent\n\n关键词正文\n',
  });

  const panel = await createPanel(t);
  const selected = await (await post(panel, '/api/select-root', { root })).json();
  const virtual = selected.parents.find((item) => item.virtual);
  const ticket = selected.tickets.find((item) => item.ticketNumber === '01');
  assert.ok(virtual);
  assert.ok(ticket);

  const body = await (await post(panel, '/api/search', { text: '关键词', ids: [virtual.id] })).json();
  // 虚拟父级没有正文，也不是目标；请求它的 id 不会牵出别人的命中。
  assert.deepEqual(body.hits, {});
  assert.equal(body.totalHits, 1);
  assert.equal(body.unreadable, 0);

  const scoped = await (await post(panel, '/api/search', { text: '关键词', ids: [ticket.id] })).json();
  assert.deepEqual(scoped.hits, { [ticket.id]: 1 });
});

test('per-id hit counts equal the shared pure function computed on the same body', async (t) => {
  const { countBodyHits, searchableMarkdownText, splitSearchTerms } = await import('../card-search.mjs');
  const root = await createWorkspace(t);
  const bodies = {
    '01-first.md': '# First\n\nType: task\nStatus: open\n\n关键词一次，另一次\n\n```\n关键词在代码块里\n```\n',
    '02-second.md': '# Second\n\nType: task\nStatus: open\n\n没有那个词，只有别的\n',
  };
  await writeFeature(root, 'demo', '# Demo\n\n关键词在规格正文\n', bodies);

  const panel = await createPanel(t);
  const selected = await (await post(panel, '/api/select-root', { root })).json();
  const byNumber = (number) => selected.tickets.find((item) => item.ticketNumber === number);

  for (const text of ['关键词', '关键词 另一次', 'first', '代码块']) {
    const body = await (await post(panel, '/api/search', { text, ids: [byNumber('01').id, byNumber('02').id] })).json();
    const terms = splitSearchTerms(text);
    for (const [number, file] of Object.entries(bodies)) {
      const ticket = byNumber(number.slice(0, 2));
      const expected = countBodyHits(searchableMarkdownText(file), terms);
      assert.equal(body.hits[ticket.id] ?? 0, expected, `${text} on ${file}`);
    }
  }
});

test('the panel ships the search row status line and renders hit marks only from body results', async (t) => {
  const panel = await createPanel(t);
  const html = await (await fetch(new URL('/', panel.url))).text();
  const client = await (await fetch(new URL('/client.js', panel.url))).text();

  assert.match(html, /id="body-search-status"[^>]*role="status"[^>]*aria-live="polite"/);
  // 命中徽标是文本，随卡片渲染；未命中时不渲染徽标与色条。
  assert.match(client, /`\$\{hitCount\} 处命中`/);
  assert.match(client, /makeElement\('span', 'entry-hit-bar'\)/);
  // 输入走防抖，清空与模式切换走立即路径。
  assert.match(client, /bodySearchDebounce\.schedule\(\)/);
  assert.match(client, /bodySearchDebounce\.cancel\(\)/);
  // 卡片仍只由既有筛选派生，搜索不改可见集合。
  assert.doesNotMatch(client, /deriveCardFilterView\(snapshot,[^)]*bodyHit/);
});

test('the preview highlights hits in the render layer only, scrolls to the first one and honours reduced motion', async (t) => {
  const panel = await createPanel(t);
  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  const css = await (await fetch(new URL('/styles.css', panel.url))).text();

  // 正文渲染接收检索词条，链接文字同样走这条通道（href 不参与）。
  assert.match(client, /function renderMarkdown\(host, markdown, headings = null, searchTerms = null\)/);
  assert.match(client, /function linkStructureSegments\(text, searchTerms\)/);
  assert.match(client, /appendTokenText\(link, linkText, searchTerms\)/);  assert.match(client, /mark\.className = 'search-hit'/);
  // 高亮来源＝当前搜索结果 + 搜索模式 + 可信快照；重画用同一份正文，不重新读盘。
  assert.match(client, /bodyHitHits\(bodySearch, \{ mode: cardSearch\.mode, stale: snapshotStale\.hidden === false \}\)/);
  assert.match(client, /function renderPreviewSearchHighlight\(\)/);
  assert.match(client, /renderPreview\(selectedPreviewRecord, selectedPreviewMarkdown/);
  // 滚到首个命中：目标位置在可见高度 40% 处，略高于中线。
  assert.match(client, /visibleHeight \* 0\.4/);
  assert.match(client, /first\.classList\.add\('search-hit--first'\)/);
  // 首个命中脉冲一次；减少动效时只剩静态底色。
  assert.match(css, /\.markdown-body mark\.search-hit \{/);
  assert.match(css, /animation: search-hit-pulse 320ms ease-out 1;/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*markdown-body mark\.search-hit--first \{ animation: none; \}/);
});

test('the result row offers switching to all only while other views hold more matches', async (t) => {
  const panel = await createPanel(t);
  const html = await (await fetch(new URL('/', panel.url))).text();
  const client = await (await fetch(new URL('/client.js', panel.url))).text();

  assert.match(html, /id="body-search-result"[^>]*hidden/);
  assert.match(html, /id="body-search-counts"/);
  assert.match(html, /id="body-search-switch-all"[^>]*hidden/);
  // 计数与入口都来自共享状态：本视图数按列表实际渲染的卡片统计。
  assert.match(client, /bodySearchSummary\(bodySearch, \{[\s\S]*?visibleIds: viewVisibleIds\(view\)/);
  assert.match(client, /本视图命中 \$\{summary\.viewHits\}[\s\S]*?全库命中 \$\{summary\.libraryHits\}/);
  assert.match(client, /shown\.length \? shown\.join\(' · '\) : '无命中'/);
  assert.match(client, /张正文不可读，未计入搜索/);
  // 入口只改过滤状态；检索词与模式原样保留，随后按新集合重算。
  assert.match(client, /bodySearchSwitchAll\.addEventListener\('click',[\s\S]*?cardFilters = switchToAllResults\(cardFilters\)[\s\S]*?startBodySearch\(\)/);
  // 检索本身从不改状态：检索入口里不出现 cardFilters，只有用户点入口时才动它。
  const startBodySearchBody = client.slice(
    client.indexOf('function startBodySearch()'),
    client.indexOf('const bodySearchDebounce'),
  );
  assert.doesNotMatch(startBodySearchBody, /cardFilters/);
  // 在途检索期间结果行收起：那一行的数字属于上一个检索词，不能拿来判断当前位置。
  assert.match(client, /const summary = view && !busy[\s\S]*?bodySearchSummary\(bodySearch, \{/);
  const switchAllBody = client.slice(
    client.indexOf('bodySearchSwitchAll.addEventListener'),
    client.indexOf("cardSearchModes.addEventListener"),
  );
  assert.match(switchAllBody, /cardSearch = \{ \.\.\.cardSearch, text: '' \}/, '切到全部只清文本筛选');
  assert.doesNotMatch(switchAllBody, /cardSearch\.text = ''/, '检索词本身不被清掉');
  assert.doesNotMatch(switchAllBody, /mode:/, '检索模式不被隐式改写');
});

test('switching filters with a card selected re-renders the list instead of blanking it', async (t) => {
  const panel = await createPanel(t);
  const client = await (await fetch(new URL('/client.js', panel.url))).text();

  const renderListBody = client.slice(
    client.indexOf('function renderList()'),
    client.indexOf('function renderSnapshot('),
  );
  // 预览核对先在本地算出本次视图，再交给同一次渲染：核对与出卡片不读两套集合。
  assert.match(renderListBody, /const view = listView\(\);[\s\S]*?syncPreviewVisibility\(view\);[\s\S]*?renderCardFilterControls\(view\);/);
  const syncBody = client.slice(
    client.indexOf('function syncPreviewVisibility('),
    client.indexOf('function renderList('),
  );
  assert.match(syncBody, /filterCandidateIds\(view\)/);
  assert.match(syncBody, /previewRetained\(\{ selectedId, visibleIds,/);
  // 预览保留判定不得复用结果行统计用的 viewVisibleIds；折叠不丢详情，因此也不能按渲染集合判断。
  assert.doesNotMatch(syncBody, /viewVisibleIds/, '预览判定复用 viewVisibleIds 会回退到旧顺序');
  // viewVisibleIds 只留在结果行统计与首个命中两处。
  const viewVisibleUsage = client.match(/viewVisibleIds\(/g) || [];
  assert.equal(viewVisibleUsage.length, 2);
  // dropExcludedPreview 只清选中与预览区，不重画列表。
  const dropBody = client.slice(
    client.indexOf('function dropExcludedPreview('),
    client.indexOf('function syncPreviewVisibility('),
  );
  assert.doesNotMatch(dropBody, /renderList\(\)|objectList\.replaceChildren/);
});

test('every browser module the panel serves is importable and exports what client.js asks for', async (t) => {
  const panel = await createPanel(t);
  const origin = new URL(panel.url).origin;
  const modules = [
    'http-entry.mjs', 'panel-host.mjs', 'http-host-adapter.mjs',
    'client.js', 'actions.mjs', 'action-templates.mjs', 'prompts.mjs', 'prompt-overrides.mjs',
    'refresh-change.mjs', 'card-filter.mjs', 'type-visual.mjs', 'group-order.mjs', 'card-search.mjs',
    'card-search-state.mjs', 'card-search-debounce.mjs', 'card-search-keyboard.mjs',
    'markdown.mjs', 'markdown-highlight.mjs', 'scrollbar-metrics.mjs', 'tick-rail-state.mjs',
    'tab-instance.mjs', 'back-to-parent.mjs', 'docs-view-state.mjs', 'todo-source-lines.mjs', 'todo-view-state.mjs', 'git-view-state.mjs', 'git-link-view-state.mjs', 'git-prompt-model.mjs', 'directory-control.mjs', 'project-tabs.mjs', 'notice-state.mjs', 'filter-menu-position.mjs',
    'list-scroll-anchor.mjs',
  ];
  const sources = new Map();
  for (const name of modules) {
    const response = await fetch(`${origin}/${name}`);
    assert.equal(response.status, 200, `${name} 应可加载`);
    assert.match(response.headers.get('content-type') || '', /javascript/, `${name} 应以 JS 提供`);
    sources.set(name, await response.text());
  }
  const exportedNames = (source) => {
    const names = new Set();
    for (const m of source.matchAll(/export\s+(?:async\s+)?(?:function|const|let|class|var)\s+([A-Za-z_$][\w$]*)/g)) {
      names.add(m[1]);
    }
    for (const m of source.matchAll(/export\s*\{([^}]+)\}/g)) {
      for (const part of m[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/).pop()?.trim();
        if (name) names.add(name);
      }
    }
    return names;
  };
  // 服务端漏挂模块时浏览器会在求值前抛错，界面只剩清空后的列表；这里逐个核对具名导入。
  for (const [name, source] of sources) {
    for (const match of source.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]\.\/([\w.-]+)['"]/g)) {
      const target = sources.get(match[2]);
      assert.ok(target, `${name} 依赖的 ${match[2]} 应被服务端挂载`);
      const available = exportedNames(target);
      for (const part of match[1].split(',')) {
        const imported = part.trim().split(/\s+as\s+/)[0]?.trim();
        if (imported) assert.ok(available.has(imported), `${name} 从 ${match[2]} 引入的 ${imported} 应有对应导出`);
      }
    }
  }
});
test('client.js only calls functions and variables it declares or receives', async (t) => {
  const panel = await createPanel(t);
  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  const declared = new Set();
  for (const m of client.matchAll(/\b(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/g)) declared.add(m[1]);
  for (const m of client.matchAll(/import\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (name) declared.add(name);
    }
  }
  // 宿主全局不在此列（window、document、fetch 等）；函数参数与解构由语法自身保证已声明。
  const globals = new Set([
    'window', 'document', 'console', 'fetch', 'Math', 'JSON', 'String', 'Number', 'Boolean', 'Object',
    'Array', 'Map', 'Set', 'Date', 'Promise', 'Error', 'TypeError', 'RangeError', 'URL', 'URLSearchParams',
    'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'Intl', 'RegExp',
    'isNaN', 'parseInt', 'parseFloat', 'undefined', 'NaN', 'Infinity', 'globalThis', 'structuredClone',
    'AbortController', 'TextEncoder', 'TextDecoder', 'WeakMap', 'localStorage', 'matchMedia', 'navigator',
    'location', 'encodeURIComponent', 'decodeURIComponent', 'setInterval', 'clearInterval', 'Blob', 'history',
  ]);
  const keywords = new Set([
    'if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'new', 'await', 'async',
    'else', 'do', 'try', 'throw', 'delete', 'void', 'yield', 'of', 'in', 'instanceof', 'case', 'with',
  ]);
  // 函数形参（async (a, b) => ... / function f(a, b)）同样算已声明。
  for (const m of client.matchAll(/(?:function\s*[A-Za-z_$]?[\w$]*\s*\(|=>?\s*\()([^)]*)\)/g)) {
    for (const part of m[1].split(",")) {
      const name = part.trim().split(/[\s=:]/)[0];
      if (name) declared.add(name);
    }
  }
  const undeclared = [];
  for (const m of client.matchAll(/(?<![\w.$'"`])([A-Za-z_$][\w$]*)\s*\(/g)) {
    const name = m[1];
    if (keywords.has(name) || declared.has(name) || globals.has(name)) continue;
    // 方法调用与成员访问已由 lookbehind 排除；剩下的可能是参数名，用行内声明再做一次豁免。
    const line = client.slice(0, m.index).split('\n').length;
    undeclared.push(`${name} @ line ${line}`);
  }
  assert.deepEqual(undeclared, [], 'client.js 不应调用既未声明也非宿主全局的标识符');
});
