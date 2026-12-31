# 研究：可维护性只读基线

对应探索地图 `.scratch/code-maintainability/map.md`。本笔记只记录 2026-12-31 在 `907d1db` 工作树上的只读事实，不做选型结论；跟踪对象是 `.github/extensions/matt-local-panel/` 与 `scripts/` 的源代码。

## 范围与方法

- 范围：`.github/extensions/matt-local-panel/` 的浏览器、服务端、MCP、Git/关联模型与测试，`scripts/` 构建同步脚本，`package.json`、`docs/git-workflow-acceptance.md`。`dist/` 为生成物，`node_modules/`、`.data/` 与 `.scratch/` 票据内容不在代码审计范围。
- 方法：四路只读子代理审计（客户端、服务端/MCP、Git/关联模型、构建与测试），加源码静态检索与行数统计；未改任何产品文件。
- 基线：`npm run test:panel` 输出 `995 tests / 994 pass / 0 fail / 1 skipped`，耗时约 59 秒；跳过项为环境限制。
- 既有结论：`docs/git-workflow-acceptance.md:55` 已把“重复渲染/状态机与 `GitLink*` 命名重复”列为不影响该规格收口的后续整理项；`.scratch/unit-test-slimming/map.md` 已完成测试精简工作，本基线不重开“测试精简”议题。

## A. 客户端（client.js 与样式）

- `client.js` 约 11,117 行、386 个顶层函数；`styles.css` 约 4,362 行；`index.html` 约 577 行。
- `client.js:145-301` 集中抓取 DOM；`client.js:319-398` 是横跨任务、文档、Git、待办、关联页的可变全局状态。纯状态模块已存在（`card-filter.mjs`、`docs-view-state.mjs`、`todo-view-state.mjs`、`git-view-state.mjs`、`git-link-view-state.mjs`），但 `client.js` 仍直接写这些状态对象（`gitState` 至少 135 处赋值、`docsState` 25 处、`todoState` 10 处），例如 `client.js:9210-9214`、`client.js:9307-9310`。
- 整树重绘与事件强耦合：`client.js:8644` 的 `renderGitView()` 整棵 `replaceChildren()`；仅开合工作树菜单或收 fallback 也全量重绘（`client.js:9140-9141`、`client.js:9176-9177`）。`client.js:2999` 的 `renderList()` 同样整表重建，随后在 `client.js:10789-10794`、`client.js:10803-10808` 手工恢复焦点与滚动。
- 成段重复渲染：提交详情 `client.js:6118-6336`（约 218 行）与 `client.js:7008-7221`（约 213 行）近乎同构；文件 Diff `client.js:6004-6117` 与 `client.js:7221-7319` 重复头部、路径、动作、状态区和 `renderGitDiffBodyContent` 调用，差异主要是数据来源与 `dataset` 动作名。
- 请求生命周期各自为政：`client.js:379-389` 至少 9 个 `AbortController`；加载函数各自管理 generation、status 与 error。
- 测试锁定源码文本：至少 19 个测试读取或请求 `client.js`。`tests/completed-children-render.test.mjs:65-81`、`tests/git-path-render.test.mjs:31-44` 以字符串定位函数后拼 `new Function`；`tests/git-path-render.test.mjs:74-78` 断言函数名精确出现 6 次；`tests/git-link-client.test.mjs:24-28` 按注释标记截段。另有 `tests/host-adapter.test.mjs:944-955` 禁止 client 直连网络、存储、剪贴板等关键隔离断言。
- 样式：`styles.css` 的 800px 断点拆成 4 块（`2285`、`3123`、`3774`、`3981`），801px 也拆成 4 块（`2230`、`2653`、`3973`、`4156`）；焦点轮廓声明至少重复三组（10 次、9 次、5 次，示例 `269`、`1112`、`1304`、`1649`）。批量去重可能改变级联优先级。

## B. 服务端与 MCP 层

- `panel-service.mjs` 实测约 1,948 行、约 48 个方法；`createPanelService` 单函数覆盖 `634-1948` 行，把扫描快照/实例 LRU 与队列、对象读取/搜索、待办、项目文档、Git 转发、提示词与技能、顺序投影装在一个闭包对象；`readObject` 约 94 行（`1328-1421`）。Git 限流与实例串行队列（`779-833`）和业务方法交织。
- `tools.mjs` 约 1,831 行。与其它模块重复的实现：
  - `tools.mjs:155-176` 的 `readSafeBuffer` 与 `workspace.mjs:100-129` 的 `readSafeMarkdown` 近似；
  - `tools.mjs:185-191` 票据号信息、`193-208` 父级可用性和 `210-235` `parseRecord` 与 `panel-service.mjs:364-376`、`167-179` 的票号统计、`finalizeTicketRecord`、父级合成规则重复；
  - 动作构造的不可读/拒绝/kind 守卫分散在 `actions.mjs:211-229`、`289-346`、`350-432`，模板展开顺序重复在 `actions.mjs:166-168`、`prompts.mjs:45-48`、`git-prompt-model.mjs:233-235`。
- 乐观并发与持久化至少五套：`tools.mjs` 目录锁与 beforeRename 复核（`20-30`、`1204-1207`、`1433-1437`）；`todo-store.mjs`（`34-46`、`54-60`、`84-90`）；`json-list-store.mjs:5-38`（recent-workspaces/project-order 复用）；`ui-preferences.mjs`（`23`、`88-114`）；`prompt-templates.mjs`（`111`、`321-340`、`435-454`）。其中既有 CAS，也有 project-order/recent 的最后写赢语义。
- 传输契约重复：`server.mjs:195-443` 约 38 条 `/api` 路由；`mcp-apps.mjs:265-1250` 约 40 个 `panel_*` 工具；`http-host-adapter.mjs:183-286` 与 `mcp-app-host-adapter.mjs:652-788` 再各写一遍参数拼装，Git 可空 `worktreeId`/`limit` 的展开在 `http-host-adapter.mjs:200-258` 与 `mcp-app-host-adapter.mjs:688-747` 近乎逐行重复。
- 校验与回执方言至少四套：`tools.mjs:22` 的 `receipt`、`34-36` 的 `assertKeys`、`1157-1178` 的 `checkedPatch`；`todo-tools.mjs:82-122`；`panel-service.mjs:1213-1234`；传输层 `mcp-server.mjs:34-44`、`mcp-apps.mjs:216-238`、`server.mjs:18-30,446-458`。错误结构/文案各不相同，属于既有对外格式。

## C. Git、关联与提示词模型

- `git-link-view-state.mjs` 约 2,138 行、49 个导出函数，同文件包含提交→票据、票据→提交两套近乎同构的状态机：`sync`（`427-466` vs `1406-1439`）、`begin`（`485-527` vs `1458-1502`）、`apply/fail`（`539-634` vs `1504-1597`）、切换作废（`984-1035` vs `2104-2137`）成对。差异有业务含义：提交方向同步失效会关闭浏览（`453-455`），票据方向保留浏览（`1428-1432`）。
- 共享目标靠手工接线：`git-view-state.mjs:3-10,1437-1502` 反向调用两个关联方向；`git-link-view-state.mjs:56-91` 再归一化目标；路径相等规则分散在 `git-link-view-state.mjs:42-51`、`git-view-state.mjs:662-676`、`git-readonly.mjs:117-125`。
- `git-readonly.mjs` 约 2,711 行、57 个顶层函数，混有执行核（`162-462`）、路径安全（`84-131`）、目标解析（`509-900`）、解析器与查询；`parseStatusPorcelainV2` 289 行（`928-1216`）、`getGitDiff` 213 行（`1840-2050`）、`parseGitDiffResult` 188 行（`1652-1839`）。已有 `gitRunner` 注入与导出解析器作为接缝。同一 Diff 的行号/统计也在服务端与客户端 `git-view-state.mjs:422-475` 各解析一次，展示用服务端计数（`client.js:6044-6045`）。
- `commit-ticket-links.mjs` 约 1,185 行；`getCommitLinks`（`582-772`）与 `getTicketLinks`（`992-1184`）各约 195 行；状态收口（`742-746` vs `1150-1154`）、歧义并入确定项（`717-720` vs `1130-1134`）重复。真实 Git/HTTP 测试 `tests/git-links-endpoint.test.mjs` 约 1,491 行，纯核心单测较少。
- `git-prompt-model.mjs` 约 710 行，`buildAction` 约 161 行分支（`288-447`）。客户端接线测试大量锁源码：`git-link-client.test.mjs` 31 处、`git-ticket-link-client.test.mjs` 16 处、`git-prompt-ui.test.mjs` 18 处，并使用注释/函数原文切片（`git-ticket-link-client.test.mjs:20-29`、`git-prompt-ui.test.mjs:8-13`）。纯模型测试则较贴行为。

## D. 浏览器模块清单、构建/同步脚本与测试入口

- 浏览器模块清单有三份副本：`module-preflight.mjs:6-40`（33 项）、`server.mjs:98-135` 静态资产表、`tests/search-endpoint.test.mjs:270-278`。具名 import/export 校验逻辑也有两份：`module-preflight.mjs:42-90` 与 `tests/search-endpoint.test.mjs:286-309`。三份当前一致但靠人工同步，`tests/module-preflight.test.mjs:44` 只断言数量 `>=25`。
- `module-preflight.mjs:4` 自述是定位完成后应删除的临时诊断层，但 `index.html:9`、`server.mjs:134` 仍保留引用，构建 `scripts/build-mcp-app.mjs:19,119` 还专门剥离它。
- 通用打包内核寄生在 Antigravity 构建脚本：`scripts/build-codex-plugin.mjs:11` 直接导入 `collectRuntimeModules`、`replaceDirectorySafely`；路径包含判断重复（`build-antigravity-plugin.mjs:71` vs `build-codex-plugin.mjs:16`）、CLI 入口重复（`build-mcp-app.mjs:156` vs `build-antigravity-plugin.mjs:540`）、成功横幅重复（`sync-antigravity-plugin.mjs:207` vs `sync-codex-plugin.mjs:322`）、目录镜像重复（`sync-antigravity-plugin.mjs:86` vs `sync-codex-plugin.mjs:149`）。
- `sync-codex-plugin.mjs:165-166` 接收 `extensionSourceDir/pluginSourceDir` 并在 `:173` 传给 `buildCodexPlugin`，但 `build-codex-plugin.mjs:40` 只解构 `outputDir`，实际始终使用模块级 `SOURCE`/`EXTENSION_SOURCE_DIR`（`:13,42,56-69`）；Codex 图标还从 Antigravity 源目录复制（`build-codex-plugin.mjs:59`）。
- `package.json:12` 的 `test:panel` 只匹配 `.github/extensions/matt-local-panel/tests/*.test.mjs`；`scripts/sync-codex-plugin.test.mjs` 的 8 项测试不在标准入口内。
- 低风险清理候选：`sync-codex-plugin.mjs:13` 的 `DEFAULT_CODEX_PLUGIN_TARGET` 无引用；`sync-antigravity-plugin.mjs:16` 的 `DEFAULT_SYNC_TARGET_DIR` 仅内部使用却导出。
- 宿主策略不可简单合并：Antigravity 全局禁止 `SKILL.md`（`build-antigravity-plugin.mjs:41-59,279`），Codex 必须打包 `skills/issue-operations/SKILL.md`（`build-codex-plugin.mjs:29-33`）；Antigravity 同步是原地递归镜像（`sync-antigravity-plugin.mjs:86-127`），Codex 同步是 staging + 备份 rename 原子替换并升版（`sync-codex-plugin.mjs:175-192`、`codex-plugin-version.mjs`）。

## 已查阅的既有笔记与结论

- `.scratch/git-workflow-integration/map.md`、`.scratch/git-status-view/map.md` 及其规格：定义了 Git 视图/关联视图的产品契约与只读安全边界；不回答本次内部结构如何重构。
- `docs/adr/0014-git-readonly-execution-and-worktree-boundary.md`、`0019-personal-mcp-write-scope.md`、`0020-project-todo-markdown-storage.md`、`0021-project-todo-mcp-boundary.md`：既有安全、并发与边界约定必须保留。
- `.scratch/unit-test-slimming/map.md`：已完成测试精简，结论只约束测试维护成本，不覆盖源代码结构。

本笔记的新事实仍待各决策票拍板；它不改变任何既有 ADR、规格或票据内容。
