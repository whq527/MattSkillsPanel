# 02: 调研 ChatGPT/Codex 桌面端对本地 MCP Apps 的 UI 承载与宿主交互能力

Type: research
Status: resolved
Label: wayfinder:research
Blocked by: —
Assignees: agent
Updated: 2026-12-23 17:25:19

## Question

查阅 OpenAI 官方一手文档（Apps SDK / Codex 桌面端文档）、`openai/codex` 源码与 MCP Apps（SEP-1865 / `@modelcontextprotocol/ext-apps`）规范，核实 Windows 下 ChatGPT/Codex 桌面客户端对 **本地 MCP Server 渲染交互式 UI（面板嵌入）** 的真实能力边界，以支撑后续 UI 路线定夺：

1. **本地 `stdio` MCP Apps 是否受支持**：ChatGPT/Codex 桌面客户端当前是否支持为本地 `stdio` MCP Server 渲染 `ui://` 资源（`text/html;profile=mcp-app` 或其他 MIME 类型），还是仅支持远端/本地 Streamable HTTP MCP Server，抑或本地插件目前仅支持纯 MCP 工具与 Skills（不渲染 UI）？
2. **UI 承载形态与入口能力**：若支持 UI，桌面端支持哪些入口形态——对话内嵌卡片（inline widget）、持久侧边栏（aux pane / side panel）、无会话全局入口（sidebar launcher / full page）？是否支持类似 Antigravity 的固定标签页或独立视图实例隔离？
3. **协议握手与 `_meta` 差异**：桌面端在 MCP `initialize` 阶段声明的 `capabilities.extensions` 字段是什么（是否声明 `io.modelcontextprotocol/ui` 或 OpenAI 专有扩展）？与现有 `.github/extensions/matt-local-panel/mcp-apps.mjs` 相比，工具和 UI 资源是否需要额外的 `_meta` 字段（如 `openai/outputTemplate`、`openai/widgetAccessible`、`ui.csp` 等），以及是否支持 `visibility: ["app"]` 隐藏内部面板工具以节省模型上下文？
4. **宿主交互与权限边界**：在桌面端 iframe 内，剪贴板写入（`clipboardWrite` 权限及降级调用 `app`-only 工具写系统剪贴板）、宿主浅/深色主题同步、点击打开本地 Markdown 文件、以及当前工作区路径传递（`roots/list` 或 `cwd`）各自支持到什么程度？

**产出要求**：全部结论须追溯至一手官方来源并附来源链接，明确区分「已证实支持」「已证实不支持」与「官方文档未说明/需实机验证」，沉淀至 `.scratch/chatgpt-codex-plugin/research/02-codex-desktop-mcp-apps-ui-capability.md`，并在本票 `## Answer` 中给出简洁结论与笔记路径。

## Answer

完整调研报告见：[../research/02-codex-desktop-mcp-apps-ui-capability.md](../research/02-codex-desktop-mcp-apps-ui-capability.md)

### 核心结论

1. **本地 `stdio` MCP Apps**：**已证实支持**（Codex 已合并入 ChatGPT Desktop，支持通过插件 `mcp.json` 或 `Settings > MCP servers` 接入本地 `stdio` Server 并读取渲染 `ui://` + `text/html;profile=mcp-app`）；但 **Codex CLI / IDE 扩展不渲染插件 UI**，且 Codex 工具结果返回 `resource_link` 块会触发 `Unexpected response type`（现有 `mcp-apps.mjs` 未返回 `resource_link`，不受影响）。
2. **UI 入口与实例隔离**：**已证实支持** `inline`、`fullscreen`、主侧栏全局入口 `_meta["openai/ui"].entrypoints: [{ type: "global" }]`、会话侧栏标签 `{ type: "thread" }` 以及 `{ type: "file" }` / `{ type: "deepLink" }`；**已证实不支持 `pip`**。每个会话 `thread` 入口实例独立（结果 `_meta["openai/widgetSessionId"]` 标识挂载实例），但 `global`/`thread` 入口打开时宿主只传 `{}`，UI 需自管 `instanceId`。
3. **协议握手与 `_meta`**：`codex-rs` 源码已证实透传 `capabilities.extensions["io.modelcontextprotocol/ui"]` 并按 `_meta.ui.visibility` 隐藏非 `"model"` 工具（`visibility: ["app"]` 可直接沿用），无需改用旧兼容别名 `openai/outputTemplate` 或 `openai/widgetAccessible`；与现有 `mcp-apps.mjs` 的主要差异是 `open_panel` 需补充 `_meta["openai/ui"].entrypoints`（`thread` + `global`），公开发布时资源还需补充 `_meta.ui.domain`。
4. **宿主交互与工作区传递**：
   - **剪贴板**：iframe 内 `navigator.clipboard.writeText()` **已证实不支持**（即便声明 `permissions.clipboardWrite` 仍抛 `NotAllowedError`），需保留 `panel_write_clipboard`（`app`-only 工具）及手动选中复制兜底。
   - **主题与本地文件**：标准 `hostContext.theme` / `styles.variables` 与桌面端扩展 `openai/files/open`（入参为本地绝对路径 `filePath`）均在规范中受支持。
   - **工作区路径**：Codex **已证实不支持 `roots/list`**，且插件 `mcp.json` 的 `stdio` Server 默认 `cwd` 为 `${PLUGIN_ROOT}`（插件缓存目录）而非项目目录，因此必须继续依赖 `open_panel({ root })` 显式传参及最近工作区/手动目录选择器回退链。

### 需在 Windows 客户端实机验证的空白项

1. Windows ChatGPT/Codex Desktop 安装本地市场 `stdio` 插件渲染 `ui://` 面板的稳定性（排查 `openai/codex#47512` 报告的间歇性 `ERR_UNEXPECTED -9` 沙箱超时与 `#38754` 子进程重复派生）。
2. Codex 视图中 `global` / `thread` 入口的实际展示位置、以及 `global` 视图内 `ui/message` / `ui/update-model-context` 的会话归属与跨会话持久性。
3. iframe 内通过 `tools/call` 调用 `app`-only 本地工具（如 `panel_write_clipboard`）在 Windows 端是否畅通、是否频繁弹出审批确认。
4. `hostCapabilities.experimental["openai/files"]` 与 `openai/files/open` 传入 Windows 绝对路径打开 `.md` 文件的实际效果，以及切换浅/深色主题时 `hostContext` 的完整字段下发情况。
