# 6. 以 MCP Apps 双端并行支持 Antigravity 插件，同时保持 VS Code 零影响

日期：2026-12-01

## 状态

已接受

## 背景

Matt 本地任务面板最初面向 VS Code Copilot Canvas 设计，后续补齐了独立浏览器启动入口与独立 `mcp-server.mjs`。Copilot Canvas 存在两项固有局限：无法在会话开始前打开画布，且面板与宿主强绑定于 VS Code。

维护者当前主力已转向 Antigravity App，希望将面板以插件形式直接嵌入 Antigravity 右侧辅助栏并在会话开始前即可使用，同时必须保证 VS Code（Copilot Canvas、独立浏览器与 VS Code 侧 `matt` MCP 工具）的既有使用完全不受影响。

Antigravity App 提供了两种右侧栏可视化承载机制（官方标准 MCP Apps 与 Sidecar Web UI），且提供了 `sendMessage` / `updateModelContext` 等会话交互能力，但仍无「仅预填输入框草稿而不自动发送」的公开 API。此外，Antigravity 插件会为内置 MCP server 加上 `<plugin>_<server>` 命名空间，并将 `${PLUGIN_ROOT}` 视为升级可覆盖目录，另提供 `${PLUGIN_DATA}` 存放持久化数据。

## 决策

1. **双端并行、单源码复用与 VS Code 零影响红线**
   - 保持 `.github/extensions/matt-local-panel/` 为唯一源码真源，同时服务 Copilot Canvas、独立浏览器与 Antigravity 插件三壳。
   - 前端仅抽出一层薄宿主/传输适配接口（HTTP 适配器用于 Copilot/浏览器，MCP App 适配器用于 Antigravity），不复制业务逻辑或界面代码。
   - `.github/extensions/matt-local-panel/` 既有入口、HTTP `/api/*` 契约、读写路径、`vscode://` 打开文件、浏览器 `localStorage` 与既有 `node --test` 单测保持 100% 向后兼容。（其中浏览器 `localStorage` 一项已被 ADR 0009 取代：界面偏好改由服务端数据目录持久化。）
   - `mcp-server.mjs` 默认启动行为保持不变（仅暴露既有 4 个 `issue_*` 工具）；仅在显式启用开关或客户端协商 MCP Apps 能力时才暴露 `ui://` 资源、`open_panel` 与 `app`-only 工具，避免影响 VS Code / Copilot 侧工具清单。

2. **采用官方标准 MCP Apps 承载 Antigravity App 桌面端 UI**
   - 仅在构建期引入 `@modelcontextprotocol/ext-apps` 与打包工具（如 `esbuild`）将前端打成单个自包含 `ui://` HTML，并输出干净独立的 Antigravity 插件包目录（例如 `dist/antigravity-plugin/`）；Node 运行时继续保持零第三方依赖。
   - 构建脚本同时提供一键同步到 `~/.gemini/config/plugins/matt-panel/` 的能力，并保留环境变量（如 `MATT_PANEL_APP_HTML`）支持开发期 UI 热重载。
   - 同时注册 **`aux_pane`**（右侧侧边栏 tab，可右键固定）与 **`global`**（左侧 Plugins 全页入口，完全脱离会话即可打开）两个入口，功能与现有面板全量对齐，服务端按视图实例隔离状态；Antigravity IDE 与 CLI 仅保证 MCP 工具与规则可用。

3. **插件合一托管 MCP Server，不打包全局工作流 Skills**
   - 插件标识为 `name: "matt-panel"`、`displayName: "Matt Panel"`、入口标题 `Matt Panel`，MCP server key 为 `matt`（Antigravity 运行时命名空间 `matt-panel_matt`）。
   - 插件打包范围限定为「面板 UI + 统一 MCP Server + 最小配套 `rules/AGENTS.md`」，不打包全局工作流 Skills，避免与用户 `~/.gemini/config/skills/` 下已定制的同名技能冲突。
   - 模型可见工具固定为 5 个（既有 4 个 `issue_*` + `open_panel({ root? })`）；面板内部全部只读/搜索/目录/模板/技能目录/偏好/系统剪贴板兜底接口全部标记 `visibility: ["app"]`，对模型隐藏且零上下文 Token 占用。
   - 在 Antigravity 侧启用插件后停用/移除全局 `~/.gemini/config/mcp_config.json` 中的独立 `matt` 条目，避免双进程重复工具（不影响 VS Code 侧配置）。

4. **纯剪贴板交付、三级默认工作区回退与侧边栏打开文件**
   - 所有宿主统一保持纯剪贴板复制（「复制提示词」与「加载技能命令」），不接入直接发送或上下文胶囊。MCP App 资源声明 `clipboardWrite` 权限，并在 iframe 拦截浏览器剪贴板时自动降级调用本地 `app`-only MCP 工具写入系统剪贴板；仍失败则明确报错。
   - 手动打开面板（宿主传 `{}`）时按三级回退链加载项目：① 工具显式传入 `root`（如 Agent 调 `open_panel({ root })`）或含 `.scratch` 的有效 `cwd` → ② 自动加载最近一次选中的工作区（顶栏醒目展示并可一键切换）→ ③ 首次无历史时展示工作区选择引导态。
   - 在 Antigravity `aux_pane` 中点击打开本地 Markdown 优先调用 `com.google.antigravity/toggle-aux-pane`（`tabType: "fileView"`）留在侧边栏预览；`global` 视图或宿主不支持时再回退提示或外部打开；Copilot/浏览器端维持 `vscode://`。

5. **持久化目录边界（补充 ADR 0004）**
   - Antigravity 插件模式下，`prompt-templates.json`、`recent-workspaces.json` 与原 `localStorage` 里的字号/主题偏好默认写入 `${PLUGIN_DATA}`（升级插件不丢失，支持环境变量覆盖路径以便与 Copilot/浏览器共享，主题跟随模式响应宿主浅/深色切换）；Copilot 与独立浏览器端仍沿用 ADR 0004 原有路径不变。（本条的存储位置与「原 `localStorage`」表述已被 ADR 0009 取代：三端界面偏好统一写入各自数据目录。）

## 影响

- Antigravity 用户无需先发起会话即可从左侧 `global` 或右侧 `aux_pane` 直接打开面板，且能与单进程 `matt` 票据工具统一启停。
- 前端与核心领域模块维持单源码真源，后续功能迭代只需写一次，双端零漂移；但需要维护一条轻量构建管线与传输适配层单测。
- 仓库新增仅限开发/构建期的 npm 依赖配置，运行时仍保持纯 Node 零外部依赖。
- 停用 Antigravity 全局独立 `matt` 后，Agent 通过 `matt-panel_matt` 调用票据工具，需由插件 `rules/AGENTS.md` 明确承接，同时保持提示词模板正文兼容 Copilot 侧 `matt-issue_*` 习惯。

## 备选方案

- **Sidecar Web UI（`sidecar.json` + `SidecarApp`）**：虽然可直接复用 `server.mjs` 与多文件静态资源、前期改造成本最低，但 `has_web_ui` / `sidecar_sdk` 不在 Antigravity 公开主推文档路径中，缺少 `global` 无会话入口，长期演进风险高于官方标准 MCP Apps。拒绝。
- **放弃 Copilot 扩展、彻底专用于 Antigravity**：会破坏维护者在 VS Code 中的既有工作流。拒绝。
- **接入 `app.sendMessage` 或 `app.updateModelContext`**：均无法实现「预填输入框可编辑草稿不发送」；前者存在误发且不可编辑风险，后者不会触发 UI 斜杠命令，且会造成双端交互割裂。拒绝。
- **将全部 Matt Skills 一并打入插件**：会与用户全局 `~/.gemini/config/skills/` 的既有自定义技能产生覆盖/冲突，违背单一职责。拒绝。
- **拆分独立 `matt` 与纯 UI 插件两个 MCP Server**：虽然能保留独立 `matt` 名称，但导致双进程、双配置维护，违背插件统一启停目标。拒绝。
- **将 `plugin.json` / `mcp_config.json` 直接混放进 `.github/extensions/matt-local-panel/`**：Copilot 与 Antigravity 专有文件混杂，不利于通过 `agy plugin validate --strict` 与干净分发。拒绝。

## 2026-12-26 修订 · 票据工具命名

上文保留历史约定。现统一使用 `issue_create`、`issue_get`、`issue_list`、`issue_patch`，按宿主实际暴露的命名空间调用。服务 `matt`、Antigravity 的 `matt-panel_matt` 和 Codex 的 `mcp__matt` 保持不变。
