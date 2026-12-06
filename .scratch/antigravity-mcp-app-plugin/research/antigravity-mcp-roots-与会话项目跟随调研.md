# 09: Antigravity MCP roots 与会话项目跟随能力调研

Type: research
Status: resolved
Label: enhancement, resolved
Blocked by: —
Assignee: agent
Updated: 2026-12-03 00:22:26
## 调研问题

Antigravity 右侧辅助栏（`aux_pane`）打开 Matt Panel 时，默认展示的是上一次打开的项目（`recentWorkspaces`），而不是当前会话所在的工作区目录。需确认：
1. `panel_*` 工具的可见性边界；
2. Antigravity 宿主是否支持 MCP `roots/list` 或工作区环境变量，以判断服务端能否自动感知当前会话项目。

## 调研结论（已实测）

1. **`panel_*` 工具模型不可见**：
   - `.github/extensions/matt-local-panel/mcp-apps.mjs` 中所有 `panel_*` 工具均配置 `_meta: { ui: { visibility: ['app'] } }`，仅对前端 App iframe 可见与可调用，模型工具列表仅暴露 `open_panel` 与 4 个 `issue_*` 工具。
2. **Antigravity 宿主未声明 `roots` 能力（已实测）**：
   - 在已安装插件 `mcp-server.mjs` 的 `initialize` 入口实测宿主请求（`clientInfo: antigravity-client v1.0.0`，`protocolVersion: 2025-11-25`）：
     - 插件子进程 `cwd` 为插件安装目录 `C:\Users\whq52\.gemini\config\plugins\matt-panel`，而非会话工作区。
     - `params.capabilities` 仅包含 `extensions`（`com.google.antigravity/ui`、`io.modelcontextprotocol/ui`）和 `elicitation`，**不包含 `roots`**。
   - `mcp_servers.md` / `mcp-app-development` 亦未提供 `${WORKSPACE_ROOT}` 变量，插件 MCP 进程由 Language Server 统一启动并在多会话间共享。
3. **服务端结构现状**：
   - `.github/extensions/matt-local-panel/mcp-server.mjs` 目前为单向请求-响应分发，不支持服务端主动向宿主发 `roots/list`；
   - `.github/extensions/matt-local-panel/panel-service.mjs` 中 `openViewSession` 对已创建的 `instanceId` 在未传入 `root` 时直接返回缓存快照，不会重跑工作区回退链。

## 结论与边界

- 在 Antigravity 宿主尚未提供 MCP `roots` 或工作区上下文变量前，插件侧边栏手动点击打开无法从协议层自动跟随当前会话项目，维持现有三级回退（显式 `root` → 有效 `cwd` → `recentWorkspaces`）。
- 会话中如需同步右侧面板到当前项目，需由模型显式调用 `open_panel({ root: "<当前工作区绝对路径>" })`，或在面板 UI 中手动/通过历史项目切换。
