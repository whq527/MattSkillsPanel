/* PROTOTYPE — 可丢弃，不进 main。纯 mock 数据，不接任何真实 git。 */
(function () {
  'use strict';

  /* ---------- 工具 ---------- */
  function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
  function hex(seed, len) { const r = rng(seed * 7919 + 13); let o = ''; while (o.length < len) o += Math.floor(r() * 16).toString(16); return o; }

  /* ---------- Diff 文本（统一格式，行号由渲染器按 hunk 头推算） ---------- */
  const LONG = '    const hint = `Git 视图在 ${width}px 窄栏下只保留精简状态条与未提交文件清单，如需查看 Diff 或历史请在宽屏或全页入口打开（Antigravity aux_pane / Codex thread 侧栏均属窄栏）；本行故意写得很长用来验证横向滚动与自动折行开关。`;';
  const D = {};

  D['unstaged:client'] = [
    '@@ -3394,9 +3394,17 @@ function setPrimaryView(next) {',
    '   if (!PRIMARY_VIEWS.includes(next)) return;',
    '   primaryView = next;',
    '   for (const tab of primaryTabs.querySelectorAll(\'[data-primary-view]\')) {',
    '     const selected = tab.dataset.primaryView === next;',
    '     tab.setAttribute(\'aria-selected\', String(selected));',
    '     tab.tabIndex = selected ? 0 : -1;',
    '   }',
    '-  docsView.hidden = next !== \'docs\';',
    '+  docsView.hidden = next !== \'docs\';',
    '+  gitView.hidden = next !== \'git\';',
    '+  if (next === \'git\' && (gitState.stale || !gitState.loaded)) void refreshGitView({ reason: \'enter\' });',
    LONG.replace(/^ {4}/, '+  '),
    '   workspaceView.hidden = next !== \'tasks\';',
    '@@ -3431,6 +3439,12 @@ function markDocsStale() {',
    '   docsState.stale = true;',
    ' }',
    ' ',
    '+function markGitStale() {',
    '+  gitState.stale = true;',
    '+}',
    '+',
    ' function resetDocsForProject() {',
    '   docsState = createDocsViewState();',
    ' }',
    '@@ -4710,7 +4724,6 @@ function bindToolbar() {',
    '   refreshButton.addEventListener(\'click\', () => {',
    '     if (primaryView === \'docs\') void refreshDocs();',
    '-    else markDocsStale();',
    '+    else if (primaryView === \'git\') void refreshGitView({ reason: \'manual\' });',
    '     else { markDocsStale(); markGitStale(); }',
    '   });',
    ' }',
  ].join('\n');

  D['staged:styles'] = [
    '@@ -2262,6 +2262,18 @@',
    ' .primary-tab:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }',
    ' .docs-view[hidden], .primary-tabs[hidden] { display: none; }',
    '+.git-view[hidden] { display: none; }',
    '+.git-view .git-status-bar {',
    '+  display: flex;',
    '+  flex-wrap: wrap;',
    '+  align-items: center;',
    '+  gap: 6px 8px;',
    '+  padding: 6px 10px;',
    '+  border-bottom: 1px solid var(--line);',
    '+  background: var(--surface-muted);',
    '+}',
    ' .docs-group { display: grid; gap: 6px; }',
  ].join('\n');
  D['unstaged:styles'] = [
    '@@ -2272,6 +2272,7 @@ .git-view .git-status-bar {',
    '   gap: 6px 8px;',
    '   padding: 6px 10px;',
    '   border-bottom: 1px solid var(--line);',
    '-  background: var(--surface-muted);',
    '+  background: var(--surface-muted);',
    '+  min-height: 36px;',
    ' }',
    '@@ -2301,3 +2302,5 @@ .docs-group-toggle {',
    '   box-shadow: none;',
    '   transform: none;',
    ' }',
    '+.git-file-row[aria-selected="true"] { background: var(--accent-soft); }',
    '+.git-file-row:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }',
  ].join('\n');

  const newMjs = [
    '// git-view-state.mjs — 「Git」一级视图的纯状态模块（零依赖）',
    'export const GIT_SUBVIEWS = Object.freeze([\'uncommitted\', \'history\']);',
    '',
    'export function createGitViewState() {',
    '  return {',
    '    loaded: false,',
    '    stale: false,',
    '    subview: \'uncommitted\',',
    '    observedWorktreeId: null,',
    '    filter: \'\',',
    '    selection: null,',
    '    history: { filter: \'\', limit: 50, selected: null },',
    '  };',
    '}',
    '',
    'export function markStale(state) {',
    '  return state.loaded ? { ...state, stale: true } : state;',
    '}',
    '',
    'export function resetForProject() {',
    '  return createGitViewState();',
    '}',
  ];
  D['new:gitviewstate'] = '@@ -0,0 +1,' + newMjs.length + ' @@\n' + newMjs.map((l) => '+' + l).join('\n');

  const adr = [
    '# 14. Git 只读执行与 Worktree 边界',
    '',
    'Status: accepted',
    '',
    '## 决定',
    '',
    '- 仅以 `spawn(\'git\', { shell: false })` 调用，参数全部走白名单。',
    '- 一律附加 `--no-optional-locks`，禁用 `ext-diff` 与 `textconv`。',
    '- 观测工作树以不透明 `worktreeId` 现查白名单，不接受客户端路径。',
  ];
  D['adr0014'] = '@@ -0,0 +1,' + adr.length + ' @@\n' + adr.map((l) => '+' + l).join('\n');

  D['rename:docs'] = [
    '@@ -18,7 +18,7 @@ export function createDocsViewState() {',
    '   return {',
    '     loaded: false,',
    '     stale: false,',
    '-    selected: null,',
    '+    selected: null, // { group, path }',
    '     filter: \'\',',
    '     expanded: new Set(),',
    '   };',
  ].join('\n');

  const legacy = ['// legacy-sync.mjs — 已被 sync-antigravity-plugin.mjs 取代', 'import { cp } from \'node:fs/promises\';', '', 'export async function legacySync(src, dst) {', '  await cp(src, dst, { recursive: true });', '}'];
  D['del:legacy'] = '@@ -1,' + legacy.length + ' +0,0 @@\n' + legacy.map((l) => '-' + l).join('\n');
  const oldNotes = ['# 旧笔记', '', '- 面板曾经只有一个视图。', '- 后来加了「文档」。'];
  D['del:oldnotes'] = '@@ -1,' + oldNotes.length + ' +0,0 @@\n' + oldNotes.map((l) => '-' + l).join('\n');

  D['unstaged:test'] = [
    '@@ -212,6 +212,14 @@ test(\'panel-service lists docs\', async () => {',
    '   const result = await service.listDocs({ root });',
    '   assert.equal(result.groups.length, 3);',
    ' });',
    '+',
    '+test(\'git view is lazy\', async () => {',
    '+  const calls = [];',
    '+  const service = createService({ spawn: (...a) => calls.push(a) });',
    '+  await service.listDocs({ root });',
    '+  assert.equal(calls.length, 0);',
    '+});',
  ].join('\n');
  D['unstaged:longpath'] = [
    '@@ -9,5 +9,5 @@ describe(\'ReviewPanel\', () => {',
    '   it(\'renders empty state\', () => {',
    '-    expect(screen.getByText(\'暂无评审\')).toBeInTheDocument();',
    '+    expect(screen.getByText(\'暂无待评审变更\')).toBeInTheDocument();',
    '   });',
    ' });',
  ].join('\n');

  D['conflict:glossary'] = { kind: 'conflict', text: [
    '# 术语表', '', '## Git 视图', '',
    '<<<<<<< HEAD',
    '面板主区域的第三个一级视图，严格只读地呈现当前项目的 Git 状态、未提交变更与历史提交。',
    '=======',
    '「Git」一级只读视图：状态摘要、未提交内容与 diff、当前 HEAD 历史。',
    '>>>>>>> codex/glossary-wording',
    '', '## 关联工作树（Linked worktree）', '',
    '同一仓库下由 `git worktree add` 创建的其他工作树。',
  ].join('\n') };
  D['conflict:map'] = { kind: 'conflict', text: [
    '# 面板新增「Git」一级只读视图', '', 'Status: open', '',
    '<<<<<<< HEAD', 'Updated: 2026-12-25 22:46:41', '=======', 'Updated: 2026-12-25 22:21:47', '>>>>>>> swarm/map-sync',
  ].join('\n') };

  D['rename:pure'] = { kind: 'rename', from: 'docs/guide/git.md', to: 'docs/guide/git-view.md' };
  D['mode:build'] = { kind: 'mode', oldMode: '100644', newMode: '100755' };
  D['empty'] = { kind: 'empty' };
  D['binary'] = { kind: 'binary', size: '184 KB' };

  // 大 Diff：超过 2000 行显示上限，验证截断提示
  (function () {
    const rows = ['@@ -1,1300 +1,1360 @@'];
    for (let i = 0; i < 2600; i++) {
      const m = i % 9;
      if (m === 3) rows.push('+  "template-' + i + '": { "title": "模板 ' + i + '", "scope": "task" },');
      else if (m === 6) rows.push('-  "template-' + i + '": { "title": "旧模板 ' + i + '" },');
      else rows.push('   "template-' + i + '": { "title": "模板 ' + i + '" },');
    }
    D['big'] = rows.join('\n');
  })();

  // 未跟踪文本：纯文本只读预览
  D['untracked:todo'] = { kind: 'untracked', text: ['# TODO', '', '- [ ] 原型窄栏 360px 走查', '- [ ] 比较 A/B/C 的 Worktree 切换误触率', '- [ ] 确认暗色下增删行可辨'].join('\n') };
  (function () {
    const rows = [];
    for (let i = 1; i <= 3100; i++) rows.push('[2026-12-25 21:' + String(i % 60).padStart(2, '0') + ':' + String((i * 7) % 60).padStart(2, '0') + '] DEBUG git status --porcelain=v2 -z --no-optional-locks (' + (i % 40) + 'ms)');
    D['untracked:log'] = { kind: 'untracked', text: rows.join('\n') };
  })();
  D['untracked:png'] = { kind: 'binary', size: '412 KB' };

  /* ---------- 工作区状态（未提交） ---------- */
  const P = '.github/extensions/matt-local-panel/';
  function e(group, code, path, diff, extra) { return Object.assign({ group, code, path, diff }, extra); }

  const dirtyMain = [
    e('unmerged', 'U', 'GLOSSARY.md', 'conflict:glossary', { xy: 'UU' }),
    e('unmerged', 'U', '.scratch/git-status-view/map.md', 'conflict:map', { xy: 'AA' }),
    e('staged', 'A', P + 'git-view-state.mjs', 'new:gitviewstate', { xy: 'A.' }),
    e('staged', 'M', P + 'styles.css', 'staged:styles', { xy: 'MM', peer: 'unstaged' }),
    e('staged', 'A', 'docs/adr/0014-git-readonly-execution-and-worktree-boundary.md', 'adr0014', { xy: 'A.' }),
    e('staged', 'R', P + 'docs-view-state.mjs', 'rename:docs', { xy: 'R.', orig: P + 'docs-state.mjs' }),
    e('staged', 'R', 'docs/guide/git-view.md', 'rename:pure', { xy: 'R.', orig: 'docs/guide/git.md' }),
    e('staged', 'D', 'scripts/legacy-sync.mjs', 'del:legacy', { xy: 'D.' }),
    e('staged', 'M', 'scripts/build-codex-plugin.mjs', 'mode:build', { xy: 'M.' }),
    e('staged', 'A', P + 'tests/.gitkeep', 'empty', { xy: 'A.' }),
    e('unstaged', 'M', P + 'client.js', 'unstaged:client', { xy: '.M' }),
    e('unstaged', 'M', P + 'styles.css', 'unstaged:styles', { xy: 'MM', peer: 'staged' }),
    e('unstaged', 'M', P + 'tests/panel-service.test.mjs', 'unstaged:test', { xy: '.M' }),
    e('unstaged', 'M', 'packages/panel/src/features/review/components/a-very-long-directory-name/AnotherVeryLongComponentNameForTesting.test.tsx', 'unstaged:longpath', { xy: '.M' }),
    e('unstaged', 'M', P + 'prompt-templates.defaults.json', 'big', { xy: '.M' }),
    e('unstaged', 'D', 'docs/old-notes.md', 'del:oldnotes', { xy: '.D' }),
    e('untracked', '?', 'notes/todo.md', 'untracked:todo'),
    e('untracked', '?', 'docs/screenshots/panel-git-wide.png', 'untracked:png'),
    e('untracked', '?', 'tmp/debug-output.log', 'untracked:log'),
  ];
  const dirtyLinked = [
    e('staged', 'M', P + 'client.js', 'unstaged:client', { xy: 'M.' }),
    e('unstaged', 'M', P + 'styles.css', 'unstaged:styles', { xy: '.M' }),
    e('untracked', '?', 'notes/todo.md', 'untracked:todo'),
  ];
  const dirtyHot = [
    e('unstaged', 'M', P + 'panel-service.mjs', 'unstaged:test', { xy: '.M' }),
  ];
  const subdirDirty = [
    e('staged', 'A', 'src/git-view.tsx', 'new:gitviewstate', { xy: 'A.' }),
    e('unstaged', 'M', 'src/index.ts', 'unstaged:longpath', { xy: '.M' }),
    e('untracked', '?', 'src/notes.md', 'untracked:todo'),
  ];

  /* ---------- Worktrees ---------- */
  const WT = {
    main:   { id: 'wt_9a1c0e4b7d2f3a58', role: 'main',   path: 'D:/git/ai/MattSkillsPanel', short: 'MattSkillsPanel', branch: 'main', head: '3c4f445', current: true },
    codex:  { id: 'wt_5be2d41c9a7f0e36', role: 'linked', path: 'C:/Users/whq52/.codex/worktrees/a3f9/MattSkillsPanel', short: 'a3f9/MattSkillsPanel', branch: 'codex/git-status-view-ui', head: '71d0b2a' },
    swarm:  { id: 'wt_c04a77e1b3d95f20', role: 'linked', path: 'D:/git/ai/.swarm/agy-fix-diff-render-2', short: 'agy-fix-diff-render-2', branch: null, detached: true, head: '9c1e4b7' },
    gone:   { id: 'wt_e83f2b6a10c4d977', role: 'linked', path: 'D:/git/ai/.swarm/agy-old-session-7', short: 'agy-old-session-7', branch: 'swarm/old-session-7', head: '1b8aa90', prunable: true },
    locked: { id: 'wt_27d9c5f48e01ab63', role: 'linked', path: 'D:/git/ai/MattSkillsPanel-wt/hotfix-locked-session', short: 'hotfix-locked-session', branch: 'hotfix/windows-path-case', head: 'f4e55c1', locked: true },
    bare:   { id: 'wt_bare', role: 'bare', path: 'D:/git/ai/MattSkillsPanel.git', short: 'MattSkillsPanel.git', bare: true },
  };

  /* ---------- 提交历史 ---------- */
  const SUBJ = [
    '新增 Git 只读采集协议、安全护栏与边缘仓库语义决策',
    '调整 ChatGPT 桌面端 Codex 插件规格与探索地图收口记录',
    '新增 Matt 本地面板未拆票规格直接实施、调整票据路由并修复阻塞态刷新',
    '合并 Codex 桌面端 Matt Panel 插件支持',
    '修复 窄栏项目标签条溢出封顶在 360px 下少减 4px',
    '新增 项目文档只读视图懒加载与切页保态',
    '调整 最小完整改动提示，要求先对齐仓内架构约定',
    '新增 顶栏项目标签条硬边印章样式',
    '修复 刷新后保留选中卡片并平滑回退',
    '重构 提示词模板 JSON 单一来源',
    '新增 面板数据目录与类型图标两篇规格及其实施票',
    '调整 技能目录双语快照刷新流程',
    '修复 Windows 下目录浏览器盘符切换丢失当前路径',
    '新增 卡片文本过滤与搜索命中刻度',
    '调整 ready-for-human 判定并修复父级终态与决策票评审误派',
    '新增 本地任务面板设计与仓库协作约定',
  ];
  const AUTH = [['DSH', 'dsh@example.com'], ['whq52', 'whq52@example.com'], ['Codex', 'codex@openai.example'], ['Antigravity', 'agy@example.com']];
  const BASE = new Date('2026-12-25T22:50:00+08:00').getTime();
  const MERGES = [3, 17, 33, 48];
  const commits = [];
  for (let i = 0; i < 62; i++) {
    const merge = MERGES.includes(i);
    const subject = merge ? "Merge branch 'prototype/topbar-project-tabs'" : SUBJ[i % SUBJ.length] + (i >= SUBJ.length ? '（第 ' + (Math.floor(i / SUBJ.length) + 1) + ' 轮）' : '');
    const au = AUTH[(i * 5 + (i >> 2)) % AUTH.length];
    const refs = [];
    if (i === 0) refs.push({ t: 'head', n: 'HEAD -> main' }, { t: 'remote', n: 'origin/main' });
    if (i === 4) refs.push({ t: 'tag', n: 'v0.9.0' });
    if (i === 8) refs.push({ t: 'remote', n: 'origin/implement-spec/chatgpt-codex-plugin' });
    if (i === 12) refs.push({ t: 'tag', n: 'v0.8.2' }, { t: 'remote', n: 'origin/hotfix/win-paths' }, { t: 'branch', n: 'release/0.8' });
    commits.push({
      hash: hex(i + 1, 40), subject, author: au[0], email: au[1],
      time: BASE - (i * 5.3 + i * i * 0.55) * 3600e3, parents: merge ? [hex(i + 2, 40), hex(i + 90, 40)] : [hex(i + 2, 40)], refs,
      body: i % 3 === 0 ? '背景：维护者要求窄栏下 Git 视图不硬塞完整功能。\n\n- 仅保留精简状态条与未提交文件清单\n- Diff 与历史改在宽屏或全页入口查看' : '',
    });
  }
  const POOL = [
    [P + 'client.js', 'M', 'unstaged:client'], [P + 'styles.css', 'M', 'staged:styles'], [P + 'git-view-state.mjs', 'A', 'new:gitviewstate'],
    ['docs/adr/0014-git-readonly-execution-and-worktree-boundary.md', 'A', 'adr0014'], [P + 'docs-view-state.mjs', 'R', 'rename:docs', P + 'docs-state.mjs'],
    ['scripts/legacy-sync.mjs', 'D', 'del:legacy'], ['scripts/build-codex-plugin.mjs', 'M', 'mode:build'], [P + 'tests/.gitkeep', 'A', 'empty'],
    ['docs/screenshots/panel-git-wide.png', 'A', 'binary'], [P + 'prompt-templates.defaults.json', 'M', 'big'],
  ];
  function commitFiles(i) {
    if (i === 11) return [];
    if (i === 9) { const out = []; for (let k = 1; k <= 120; k++) out.push({ code: 'A', path: 'src/generated/catalog/entry-' + String(k).padStart(3, '0') + '.mjs', diff: 'new:gitviewstate' }); return out; }
    const n = i === 3 ? 4 : 3 + (i % 5);
    const out = [];
    for (let k = 0; k < n; k++) { const p = POOL[(i * 3 + k * 2) % POOL.length]; if (!out.some((o) => o.path === p[0])) out.push({ code: p[1], path: p[0], diff: p[2], orig: p[3] }); }
    if (i === 2 && !out.some((o) => o.diff === 'binary')) out.push({ code: 'A', path: 'docs/screenshots/panel-git-wide.png', diff: 'binary' });
    return out;
  }

  /* ---------- 场景 ---------- */
  const ready = (o) => Object.assign({ repoState: 'ready', branch: 'main', upstream: 'origin/main', ahead: 2, behind: 1, op: null, scope: null }, o);
  const SCN = {
    dirty:   ready({ label: '常规脏工作区（合并中，含冲突 / MM / 重命名 / 长路径）', op: 'MERGE', worktrees: [WT.main], status: { [WT.main.id]: dirtyMain } }),
    multi:   ready({ label: '多 Worktree（主 + AI 会话派生，含 detached / locked / prunable / bare）', op: 'MERGE', worktrees: [WT.main, WT.codex, WT.swarm, WT.gone, WT.locked, WT.bare], status: { [WT.main.id]: dirtyMain, [WT.codex.id]: dirtyLinked, [WT.swarm.id]: [], [WT.locked.id]: dirtyHot } }),
    clean:   ready({ label: '干净工作区（有提交）', ahead: 0, behind: 0, worktrees: [WT.main], status: { [WT.main.id]: [] } }),
    unborn:  ready({ label: '空仓（尚无提交）', repoState: 'unborn', upstream: null, ahead: 0, behind: 0, branch: 'main', worktrees: [WT.main], status: { [WT.main.id]: [] }, noCommits: true }),
    subdir:  ready({ label: '处于上级仓库子目录（pathspec 限定）', scope: 'packages/panel', worktrees: [WT.main], status: { [WT.main.id]: subdirDirty } }),
    'subdir-missing': ready({ label: '子目录在观测工作树中不存在', repoState: 'subdir-missing', scope: 'packages/panel', worktrees: [WT.main, WT.codex], status: {} }),
    'not-a-repo': { label: '非 Git 目录', repoState: 'not-a-repo', worktrees: [], status: {} },
    'git-unavailable': { label: '缺 git 命令', repoState: 'git-unavailable', worktrees: [], status: {} },
  };

  window.GX_DATA = { SCN, WT, D, commits, commitFiles, BASE };
})();
