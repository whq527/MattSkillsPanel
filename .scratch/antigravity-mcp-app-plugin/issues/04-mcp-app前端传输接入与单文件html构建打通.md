# 04: MCP App前端传输接入与单文件HTML构建打通

Type: task
Status: done
Label: enhancement
Blocked by: 02, 03
Assignees: agent
Updated: 2026-12-02 22:43:39
## What to build

打通 Antigravity MCP Apps 的**第一条端到端可运行垂直链路**：把票据 02 抽离的前端适配接缝接入票据 03 的 MCP 服务，并在构建期产出严格 CSP 自包含的单文件 HTML 界面，让面板能够通过 `ui://` 加载并完成默认工作区定位、目录浏览切换、卡片列表与既有筛选浏览、以及单张卡片 Markdown 预览。

- **前端 MCP App 传输适配器**：
  - 在构建工具链（仅 devDependencies）引入官方 `@modelcontextprotocol/ext-apps`，实现面向 Antigravity 的 MCP App 宿主适配器；
  - 视图挂载时生成独立视图实例标识，通过 `callServerTool` 与所属 MCP 服务通信（遵守合理并发控制），不依赖浏览器地址栏参数；
  - 接收 `open_panel` 下发的初始结果或主动触发初始化工具，按三级回退链呈现默认项目数据或空工作区选择引导态；
  - 当会话内 Agent 再次调用 `open_panel({ root })` 更新项目时，当前活跃视图能就地同步切换到新工作区；
  - 遇到服务端实例因重启或闲置被回收时，自动重建视图实例并刷新恢复，不陷入报错死循环。
- **构建期单文件 HTML 打包**：
  - 引入轻量构建打包工具（仅 devDependencies），从同一份前端源码真源将页面模板、全部共享纯函数模块、样式表与 MCP App 启动入口内联打包为单个自包含 HTML；
  - 严格兼容 MCP App 默认 CSP（无外部脚本/样式表/字体 CDN 加载），体积远低于 10 MiB 上限，且保留窄版面响应式布局适配右侧辅助栏宽度；
  - 接通票据 03 的 `ui://` 资源读取默认指向构建产物（同时保留开发期环境变量覆盖能力），不改变既有扩展目录的零运行时第三方依赖原则。

## Acceptance criteria

- [x] 通过构建脚本可产出单个自包含 HTML 产物：不含任何外部 `<script src>` / `<link rel="stylesheet">` 或外链资源，体积显著低于 10 MiB，且不向既有扩展源码目录写入 `node_modules`
- [x] `resources/read` 读取构建后的 `ui://` 资源返回完整非空单文件 HTML 与 `text/html;profile=mcp-app` MIME 类型
- [x] 前端 MCP App 适配器在纯 Node 契约测试（注入模拟 MCP App 客户端与服务端）中端到端跑通：初始启动（含显式 `root`、最近工作区、空引导态三种路径）、目录浏览与切换工作区、刷新快照、单文件 Markdown 预览，以及实例过期后的自动重建恢复
- [x] 同时初始化两个 MCP App 视图实例并分别切换不同工作区与筛选条件时，两边视图状态完全隔离、互不串台
- [x] 既有 HTTP 模式、Copilot Canvas 入口、独立浏览器入口及全部 23 组既有单测保持全绿，无任何回归

## Comments

### agent — 2026-12-02T14:43:39.623Z

已完成实施、单文件构建验证、全量回归测试与 Standards + Spec 双轴独立代码审查，全部验收判据已满足并关闭票据：
- 新增根级 `package.json`（仅 `devDependencies` 引入 `@modelcontextprotocol/ext-apps` 与 `esbuild`，`.gitignore` 忽略 `/node_modules/` 与 `/dist/`，确保 `.github/extensions/matt-local-panel/` 零 `node_modules` 与零运行时第三方依赖）。
- 新增 `mcp-app-host-adapter.mjs`（零第三方导入的纯 ESM 宿主适配器，支持独立 `instanceId`、默认上限 4 的 `callServerTool` 并发控制、`open_panel` 初始/在途/后续 `toolresult` 切根同步、三级回退链与显式非法根引导态、`409 INSTANCE_EXPIRED` 单飞去重恢复与防死循环）与 `mcp-app-entry.mjs`（构建期接入官方 `App`，先注册事件回调再 `connect()`）。
- 新增 `scripts/build-mcp-app.mjs`（复用 `mcp-apps.mjs` 路径与 10 MiB 上限真源，从单一真源 `index.html` + `styles.css` + `mcp-app-entry.mjs` 打包产出严格 CSP 自包含单文件 `dist/antigravity-plugin/app.html`，当前体积 614.6 KiB，保留 `@media (max-width: 800px)` 窄版面响应）；更新 `mcp-apps.mjs` 默认按 `MATT_PANEL_APP_HTML` → `--app-html` → 扩展目录 `app.html` → `dist/antigravity-plugin/app.html` → 占位 HTML 顺序提供 `ui://matt-panel/app.html`；更新 `client.js` 补齐 `cwd`/`recent`/`explicit` 启动提示与外部切根状态重置。
- 新增 `tests/mcp-app-adapter.test.mjs`（5 组纯 Node 契约与构建集成测试，含单文件 JS `vm.Script` 语法解析校验、在途 `toolresult` 竞态防丢、并发上限、防死循环过期恢复与双视图状态隔离）；已修复双轴审查发现的 `.notice.error` 样式类、在途 `toolresult` 丢失竞态、监听广播重复及测试路径幂等问题。
- 全量 27 组测试套件复跑全绿：349 passed / 0 failed / 1 skipped（既有 Windows ACL 跳过）。

