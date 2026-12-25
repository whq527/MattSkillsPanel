# ChatGPT 桌面端 Codex 插件支持

Status: closed
Label: wayfinder:map
Updated: 2026-12-25 10:13:43

## Destination

产出一份可直接移交实施的完整规格（`.scratch/chatgpt-codex-plugin/spec.md`），并按需同步 `GLOSSARY.md` 与 ADR，明确 Windows 下 ChatGPT/Codex 桌面客户端接入 Matt Panel 插件的完整方案：**以本地 MCP 票据工具与配套 MCP 操作 Skill 为第一优先级，面板 UI 嵌入为第二优先级**（顺带保证 Codex CLI 纯工具可用）。

走完这张图 = 所有影响协议、插件打包、同步机制、配套操作 Skill 与 UI 嵌入/降级的决定都已定夺，规格可直接交由 `/to-spec` → `/to-tickets` 推进；**不是**在本图内直接编写产品代码或修改构建产物。

## Notes

- **目标宿主实景**：用户确认目标为 Windows 下的 ChatGPT 桌面客户端内的 Codex 环境（界面左上角 `Codex`，侧栏含「插件」页签，页内分「插件 / 技能」两栏与「添加」入口）。
- **既有架构与红线（单源码真源）**：
  - `.github/extensions/matt-local-panel/` 是唯一源码真源，当前并行服务 VS Code Copilot Canvas、独立浏览器与 Antigravity 插件三端，详见 `docs/adr/0006-antigravity-mcp-app-dual-host.md`。
  - `mcp-server.mjs` 当前通过 `stdio` 暴露 4 个票据工具（`issue_list`、`issue_get`、`issue_create`、`issue_patch`），在启用 `--ui` / `--plugin-ui` 或客户端声明 `io.modelcontextprotocol/ui` / `com.google.antigravity/ui` 时暴露 `ui://matt-panel/app.html`、`open_panel` 及 `visibility: ["app"]` 内部工具（见 `mcp-apps.mjs`）。
  - Antigravity 插件采用独立清单目录 `antigravity-plugin/`、`dist/antigravity-plugin/` 构建产物与 `scripts/build-antigravity-plugin.mjs` / `sync-antigravity-plugin.bat` 一键同步模式；运行时保持纯 Node 零第三方依赖。
  - 面板四份用户可写状态（提示词覆盖、最近工作区历史、界面偏好、项目标签顺序）落在面板数据目录，解析优先级为 `MATT_PANEL_DATA_DIR` > 显式指定目录 > `.data`（见 `docs/adr/0009-panel-data-directory.md` 与 `docs/adr/0011-project-tab-order-single-list.md`）。
- **已锁定的前置口径（建图前两轮盘问拍板）**：
  1. **优先级排序**：MCP 票据服务与操作 Skill 优先。日常使用浏览器，Codex 原生入口作为补充，按 06 定版。
  2. **平台边界**：Windows 下 ChatGPT/Codex 桌面客户端为唯一一等公民验收目标；Codex CLI 顺带保持 MCP 票据工具可用。
  3. **既有三端零影响**：VS Code Copilot Canvas、独立浏览器、Antigravity 插件的既有入口、HTTP/MCP 契约与单测 100% 保持不变。
  4. **打包边界**：插件只打包 Matt Panel 本体（统一 `matt` MCP Server + 最小配套 MCP 操作 Skill/规则 + 按最终决定打包的面板 UI 资产），**不打包** 27 篇 Matt Pocock 全局工作流 Skills（避免与用户本机全局技能冲突；面板内只读「技能目录」视图仍随面板保留）。
  5. **数据目录**：默认使用独立于插件安装目录的持久化目录（宿主提供数据目录变量则优先使用，否则落约定用户目录），升级不丢数据，并继续支持 `MATT_PANEL_DATA_DIR` 跨宿主共享。
  6. **工程组织**：沿用独立静态清单目录 + `dist/<target>/` 构建产物 + 一键构建与本机同步脚本的模式。
- **调研笔记存放约定**：本努力的调研文档统一保存在 `.scratch/chatgpt-codex-plugin/research/`，引用时记录路径与一句话结论，不粘贴全文。
- **会话规矩**：本图每会话最多解一张票（`research` 票可并行批量解）；决策票先认领（`assignee`）再工作，答案写入 `## Answer` 并置为 `resolved`，再回填本图的 `## Decisions so far`。涉及领域术语变化时同步 `GLOSSARY.md`（参考 `domain-modeling` 与 `grilling` 技能）。

## Decisions so far

<!-- the index: one line per closed ticket, enough to judge relevance, then zoom the link for the detail the ticket holds -->

- [调研 ChatGPT/Codex 桌面端本地插件规范、安装同步与 MCP 操作 Skill 机制](issues/01-调研-chatgpt-codex-桌面端本地插件规范-安装同步与-mcp-操作-skill-机制.md)：Codex 并行支持 Agent Plugins 1.0.0（根 `plugin.json` + `mcp.json` + `skills/`，支持 `${PLUGIN_ROOT}` / `${PLUGIN_DATA}` 与默认 `cwd="${PLUGIN_ROOT}"`，禁反斜杠）与旧 `.codex-plugin/` 格式（不展开 `${PLUGIN_ROOT}`）；本地通过 `~/.agents/plugins/marketplace.json` / 仓库 marketplace 发现并按版本缓存至 `$CODEX_HOME/plugins/cache/...`（同版本修改不自动覆盖，全局 `config.toml` 同名 MCP 优先级高于插件）；工具按 `<server_key>` 命名（无插件前缀）；插件不支持 `AGENTS.md` / `rules/`，需靠 `<plugin>:<skill>`（与全局技能隔离）+ MCP `instructions` 注入纪律，详见 `research/01-codex-desktop-plugin-and-mcp-skill-spec.md`（含 4 项 Windows 实机待验项）。
- [调研 ChatGPT/Codex 桌面端对本地 MCP Apps 的 UI 承载与宿主交互能力](issues/02-调研-chatgpt-codex-桌面端对本地-mcp-apps-的-ui-承载与宿主交互能力.md)：桌面端已支持本地 `stdio` MCP Apps（`io.modelcontextprotocol/ui` 与 `visibility: ["app"]` 可复用），支持 `inline`、`fullscreen` 与 `openai/ui.entrypoints`（`thread` 会话侧栏 + `global` 全局侧栏）；iframe 原生剪贴板受禁需走 `panel_write_clipboard` 兜底，支持 `openai/files/open` 绝对路径打开本地文件与主题同步，但不支持 `roots/list`（`cwd` 默认为 `${PLUGIN_ROOT}`），详见 `research/02-codex-desktop-mcp-apps-ui-capability.md`（含 4 项 Windows 实机待验项）。
- [定夺插件核心形态、MCP 工具命名与配套操作 Skill 边界](issues/03-定夺插件核心形态-mcp-工具命名与配套操作-skill-边界.md)：采用 Agent Plugins 1.0.0（`matt-panel` / `Matt Panel` / `matt`），四工具按宿主映射，仅随包分发 `issue-operations` 并以 MCP instructions 补充纪律，显式传 root，数据默认用 `${PLUGIN_DATA}`、允许 `MATT_PANEL_DATA_DIR` 覆盖，个人级本地插件市场按内容变化升版同步，实机验证见 [05](issues/05-验证-windows-codex-桌面端本地插件发现-版本刷新与票据工具加载.md)。
- [定夺面板 UI 嵌入路线、协议兼容与降级策略](issues/04-定夺面板-ui-嵌入路线-协议兼容与降级策略.md)：复用现有面板，按视图隔离项目，复制、文件与主题逐项降级。入口选择和发现条件以 06 实测定版为准。

- [验证 Windows Codex 桌面端本地插件发现、版本刷新与票据工具加载](issues/05-验证-windows-codex-桌面端本地插件发现-版本刷新与票据工具加载.md)：实测采用 USERPROFILE 显式注册、市场搜索安装，内容变化升版后重启并核对实际加载。同版仍用旧缓存，升版四工具和 Skill 更新且数据标记延续，面板验证转 06。

- [验证 Windows Codex 桌面端对现有 Matt Panel 的加载与宿主交互](issues/06-验证-windows-codex-桌面端对现有-matt-panel-的加载与宿主交互.md)：06-B 实测通过会话右侧标签与左侧全局大面板，浏览器仍为日常入口，不交付行内卡片。见 [ADR 0013](../../docs/adr/0013-codex-panel-entrypoints.md)。

## Not yet specified

无遗留雾区。

- 构建与验证已交给 [规格](spec.md) 07–10。scripts/build-codex-plugin.mjs 复用单文件 HTML 构建、运行模块收集和目录替换，清单校验与市场同步按宿主分开。
- 桌面发现和纯工具兼容已交给 [规格](spec.md) 11，视图、状态和交互由 12–16 承接。入口以 06 和 ADR 0013 为准。

## Out of scope

- 直接在本图内编写产品代码、修改构建脚本或发布构建产物（本图只产出决策与规格路线）。
- ChatGPT 网页端（Web）接入，以及依赖 ngrok / Cloudflare Tunnel 等公网穿透方案（除非调研证明桌面端本身无法使用本地传输，届时另行重审范围）。
- 面向多用户的公网 SaaS 托管、OAuth 多账号体系与 OpenAI 公共插件/应用商店上架审核。
- 将 27 篇 Matt Pocock 全局工作流 Skills 打包进本插件。
- 修改或破坏 VS Code Copilot Canvas、独立浏览器、Antigravity 插件的既有入口、协议契约与测试。

## 交棒记录

- 2026-12-23 [ChatGPT 桌面端 Codex 插件支持](spec.md)

- 已拆为 07–16 并完成实施，验收范围与限制见 [规格收口记录](spec.md#收口记录)。

## Comments

### Codex — 2026-12-25T02:12:46.827Z

正常完成。01–06 均为 resolved，Decisions so far 六条链接逐一匹配。调研见 research/，插件边界与入口见 docs/adr/0012-codex-plugin-identity.md、docs/adr/0013-codex-panel-entrypoints.md。两处待定问题已交棒 spec.md 的 07–16，实施由 4f76e46 合入 main，无待转出探索项。
