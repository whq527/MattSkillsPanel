# 调研：ChatGPT/Codex 桌面端对本地 MCP Apps 的 UI 承载与宿主交互能力

- **关联探索地图**：`chatgpt-codex-plugin`
- **关联调研票**：#02（`调研 ChatGPT/Codex 桌面端对本地 MCP Apps 的 UI 承载与宿主交互能力`）
- **调研时间**：2026-12-23
- **对照基线**：[mcp-apps.mjs](file:///E:/ai/MattSkillsPanel/.github/extensions/matt-local-panel/mcp-apps.mjs)
- **结论分级约定**：每项结论均严格区分为 **「已证实支持」「已证实不支持」「官方文档未明确 / 需 Windows 客户端实机验证」**，并附一手官方出处。

---

## 0. 执行摘要（Executive Summary）

1. **本地 `stdio` MCP Apps 在 ChatGPT/Codex 桌面端已架构级打通，但 Windows 端存在真实稳定性缺陷需实机验证**：2026 年 7 月起 ChatGPT 桌面端已将 Codex 合并为其内置视图；OpenAI 官方文档已明确支持插件打包本地 `stdio` MCP Server（`Desktop only`），且 `openai/codex` 主干源码与 Windows 实测日志（`26.917.6896.0`）证实桌面端会通过 `io.modelcontextprotocol/ui` 读取并渲染本地 `stdio` Server 的 `ui://` 资源（`text/html;profile=mcp-app`）。但同时存在 Windows 端沙箱间歇性白屏/黑屏超时（`ERR_UNEXPECTED -9`）以及禁止在工具结果返回 `resource_link` 块的已知缺陷。**Codex CLI 与 IDE 扩展不渲染插件 UI**。
2. **UI 入口形态支持对话内嵌、全屏、会话侧栏标签与全局侧栏，不支持 PiP**：通过 OpenAI 专有元数据 `_meta["openai/ui"].entrypoints`，桌面端支持 `inline`、`fullscreen`、会话级侧栏面板（`type: "thread"`）、主侧栏全局全屏入口（`type: "global"`）、文件扩展名处理器（`type: "file"`）及深链（`type: "deepLink"`），**明确不支持 `pip`**。需注意 `global`/`thread` 入口打开时宿主只传 `{}`，需要 UI 侧自管 `instanceId`（可结合 `openai/widgetSessionId`）。
3. **协议握手与 `_meta` 与现有 `mcp-apps.mjs` 高度兼容，仅入口声明与可选 CSP/DisplayMode 需适配**：`codex-rs` 源码明确放行 `io.modelcontextprotocol/ui` 扩展并按 `_meta.ui.visibility`（不含 `"model"` 则对模型隐藏）过滤模型可见工具，保留 `app`-only 工具供 UI 调用；主要差距在于 `mcp-apps.mjs` 的 `open_panel` 仅声明了 `com.google.antigravity/ui.entrypoints`（含 `aux_pane`），需补充 `_meta["openai/ui"].entrypoints`（`thread` + `global`）。
4. **宿主交互边界明确存在“三行两断”**：
   - **剪贴板**：iframe 内 `navigator.clipboard.writeText()` **已证实不支持**（即使声明 `permissions.clipboardWrite` 仍被拒绝，需走 `app`-only 工具写系统剪贴板并保留手动复制兜底）；
   - **主题同步**：标准 `hostContext.theme` / `styles.variables` 与 `window.openai.theme` **已证实规范支持**；
   - **本地文件打开**：桌面端提供专有 RPC `openai/files/open`（由 `hostCapabilities.experimental["openai/files"]` 宣告），需传入执行宿主绝对路径；
   - **工作区路径传递**：Codex **已证实不支持 `roots/list`**；且**插件 `mcp.json` 内的 `stdio` Server 默认 `cwd` 为 `${PLUGIN_ROOT}`（插件缓存目录）而非用户工作区**，因此插件内建面板无法通过 `process.cwd()` 或 `roots/list` 感知项目根目录，必须由模型调用 `open_panel({ root })` 传入或由用户在面板内手动选择。

---

## 1. 本地 `stdio` MCP Apps 是否受支持

### 1.1 客户端形态背景（ChatGPT 桌面端与 Codex 统一）
- **已证实支持**：2026 年 7 月起，Codex 桌面应用已整合入 **ChatGPT desktop app** 的专用视图（保留独立历史与开发者工作流），在 Windows 上通过原生 PowerShell + Windows Sandbox（`mxc` / `elevated` / `unelevated`）或 WSL2 运行，官方明确支持插件（plugins）、技能（skills）与 MCP Servers。
  - 出处：[What's new | ChatGPT Learn](https://developers.openai.com/codex/whats-new)、[Windows sandbox | ChatGPT Learn](https://developers.openai.com/codex/windows.md)、[ChatGPT desktop app for Windows | ChatGPT Learn](https://learn.chatgpt.com/docs/windows/windows-app)

### 1.2 本地 `stdio` MCP Server 与插件打包支持
- **已证实支持（连接与运行）**：
  - ChatGPT 桌面端支持在 `Settings > MCP servers` 直接添加 `STDIO` 或 `Streamable HTTP` 服务器；
  - 在 Agent Plugins 规范（`plugin.json` + `mcp.json`）中，官方明确支持配置本地 `stdio` MCP Server（标注为 **Desktop only**，仅可从桌面端安装并在本地线程使用）；
  - `codex-rs` 源码 `parse_agent_plugin_mcp_config` 原生解析 `mcp.json`（`$schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json"`）中的 `"type": "stdio"`，支持裸命令名或 `./` 相对路径及 `${PLUGIN_ROOT}` / `${PLUGIN_DATA}` 占位符展开。
  - 注意：**公开发布到 OpenAI Plugin Directory** 的本地 `stdio` 插件需要组织白名单审批（`Approval required`），但**本地/团队私有安装**可通过仓库级 `.agents/plugins/marketplace.json` 或个人 `~/.agents/plugins/marketplace.json` 直接加载，无需官方目录审核。
  - 出处：[Model Context Protocol | ChatGPT Learn](https://developers.openai.com/codex/mcp)、[Submit desktop-only plugins](https://developers.openai.com/plugins/deploy/desktop-only.md)、[Package your plugin](https://developers.openai.com/plugins/build/plugins.md)、[codex-rs agent_plugin_config.rs](https://raw.githubusercontent.com/openai/codex/main/codex-rs/codex-mcp/src/agent_plugin_config.rs)

### 1.3 本地 `stdio` 渲染 MCP Apps UI（`ui://` + `text/html;profile=mcp-app`）
- **已证实支持（协议链路与桌面端实机机制）**：
  - OpenAI 官方 UI 文档明确 ChatGPT 实现开放标准 **MCP Apps**（`ui://` + `mimeType: "text/html;profile=mcp-app"`，iframe + JSON-RPC over `postMessage`）；文档也提及直接在 Codex Desktop 配置的 MCP Server 使用基于注册的 widget origin（区别于远程 HTTPS 端点基于 URL SHA-256 的沙箱 origin）。
  - `codex-rs` 源码已完整打通 MCP Apps 协议链路：
    - `codex-rs/protocol/src/mcp.rs` 定义 `MCP_APP_UI_EXTENSION_ID = "io.modelcontextprotocol/ui"`；
    - `codex-rs/codex-mcp/src/client_capabilities.rs` 允许把 app-server 宿主传入的 `io.modelcontextprotocol/ui` 透传给下游 MCP Server（含本地 `stdio`）；
    - `codex-rs/app-server/README.md` 记录 `mcpToolCall.mcpAppUi`（含 `resourceUri` 与 `preferredModelDisplayMode`）以及 `mcpServer/resource/read` 转发给 MCP `resources/read`。
  - Windows 桌面端实际运行证据：`openai/codex#47512`（2026-09-23，Windows 10 Pro x64，Codex Desktop `26.917.6896.0`）日志直接证明本地 Python `stdio` MCP Server 返回 `_meta.ui.resourceUri` 后，桌面端成功执行 `mcp_app_ui_resource_read_finished outcome=success mimeType="text/html;profile=mcp-app"` 并启动 `codex-sandbox:` 渲染面板（此前 2026 年 5 月 `#21019` 时期曾被 `enable_mcp_apps` 门控默认关闭）。
  - 出处：[Add UI to your MCP server](https://developers.openai.com/plugins/build/chatgpt-ui.md)、[codex-rs protocol/mcp.rs](https://raw.githubusercontent.com/openai/codex/main/codex-rs/protocol/src/mcp.rs)、[codex-rs app-server/README.md](https://raw.githubusercontent.com/openai/codex/main/codex-rs/app-server/README.md)、[openai/codex#47512](https://github.com/openai/codex/issues/47512)

- **已证实不支持（其他 Codex 宿主表面 & 特定载荷）**：
  - **Codex IDE 扩展**：不支持 Plugins；
  - **Codex CLI**：有 `/plugins` 浏览器可管理插件的 Skills 与 MCP 工具，但终端环境不渲染 MCP Apps iframe UI；
  - **工具返回 `resource_link` 块**：`openai/codex#41280`（Codex Desktop `0.150.0-alpha.8` / ChatGPT Desktop `26.820.60940`）证实若 `tools/call` 返回的 `content` 中包含 `resource_link`（即使符合 MCP Apps 规范），会触发 `rmcp` `ServiceError::UnexpectedResponse` 导致整次工具调用失败。现有 `mcp-apps.mjs` 仅返回 `text` + `structuredContent`，不返回 `resource_link`，可规避此问题。
  - 出处：[Plugins | ChatGPT Learn](https://developers.openai.com/codex/plugins.md)、[openai/codex#41280](https://github.com/openai/codex/issues/41280)

- **需 Windows 客户端实机验证**：
  - **Windows 沙箱渲染稳定性**：`openai/codex#47512` 报告在 Windows 上当本地 `stdio` Server 变更版本化的 `ui://` URI 并重载连接后，面板会间歇性在 `guest_attached` 阶段出现暗色空白面板，报错 `guest_load_failed errorCode=-9 ERR_UNEXPECTED` 与 20 秒 `handshake` 超时；
  - **Windows `stdio` 子进程生命周期**：`openai/codex#38754` 报告 Windows Codex Desktop 曾存在单任务多轮对话重复派生且不回收本地 `stdio` MCP 子进程的问题；
  - **桌面端版本与入口门控**：需在目标用户的 Windows ChatGPT/Codex Desktop 实机确认 `local marketplace` 安装的 `stdio` 插件是否无须额外开关即可渲染 `ui://` 面板。

---

## 2. UI 承载形态、入口能力与多视图实例隔离

### 2.1 支持的入口与呈现形态
依据 OpenAI MCP Extensions 规范（`openai/mcp-extensions` `docs/spec.md`）及插件文档，Desktop 端承载能力如下：

| 入口 / 显示形态 | 声明方式 | 桌面端状态 | 行为与约束 | 一手出处 |
|---|---|---|---|---|
| **Inline（对话内嵌卡片/轮播）** | 工具声明 `_meta.ui.resourceUri`；资源 `_meta["openai/ui"].availableDisplayModes` 可含 `"inline"` | **已证实支持** | 默认作为对话内嵌组件出现在模型回复上方；遵循 `containerDimensions` / `ui/notifications/size-changed` 自动调高。 | [chatgpt-ui.md](https://developers.openai.com/plugins/build/chatgpt-ui.md)、[ui-guidelines.md](https://developers.openai.com/plugins/concepts/ui-guidelines.md) |
| **Fullscreen（全屏视图）** | `_meta["openai/ui"].availableDisplayModes: ["inline", "fullscreen"]` 或 `ui/request-display-mode` | **已证实支持** | 全屏展示，底部仍保留宿主浮动输入框（composer），可通过 `hostContext["openai/occludingRects"]` 避让遮挡区域。若同时声明 `inline` 与 `fullscreen` 且未指定 `preferredDisplayMode`，默认进入 `fullscreen`。 | [openai/mcp-extensions spec.md](https://github.com/openai/mcp-extensions/raw/main/docs/spec.md#display-modes) |
| **Global Entrypoint（全局侧栏入口）** | 工具 `_meta["openai/ui"].entrypoints: [{ type: "global" }]` | **已证实支持** | 出现在主侧栏导航中，点击以全屏打开；**工具必须接受 `{}` 作为参数**。支持 `codex://plugins/{pluginId}@{marketplace}/app/{toolName}?path=...` 深链与 `openai/notifications/navigate`。 | [openai/mcp-extensions spec.md](https://github.com/openai/mcp-extensions/raw/main/docs/spec.md#global-entrypoint) |
| **Thread Entrypoint（会话侧边面板标签）** | 工具 `_meta["openai/ui"].entrypoints: [{ type: "thread" }]` | **已证实支持** | 在单个会话的右侧/内容标签栏作为新 tab 打开（Conversation panels）；**工具必须接受 `{}` 作为参数**；**每个会话各自持有独立入口实例**。支持用 `document.title` 和 `<link rel="icon">` 自定义 tab 标题与图标。 | [openai/mcp-extensions spec.md](https://github.com/openai/mcp-extensions/raw/main/docs/spec.md#thread-entrypoint)、[extensions](https://developers.openai.com/plugins/build/extensions) |
| **File Extension Entrypoint（文件视图入口）** | 工具 `_meta["openai/ui"].entrypoints: [{ type: "file", extensions: [".md", ...] }]` | **已证实支持**（仅 Desktop） | 用户在会话中打开匹配扩展名文件时在会话侧栏面板打开；支持 `resources/read`、`resources/subscribe` 及 `openai/resources/write` 回写，且本地 MCP `tools/call` 会附带 `_meta["openai/resource"].path`。 | [openai/mcp-extensions spec.md](https://github.com/openai/mcp-extensions/raw/main/docs/spec.md#file-extension-entrypoint) |
| **Deep Link Entrypoint** | 工具 `_meta["openai/ui"].entrypoints: [{ type: "deepLink", patterns: [...] }]` | **已证实支持**（仅 Desktop） | 拦截本地会话中点击的 HTTP/HTTPS 链接并在标签页打开（不支持 `localhost` 与 IP）。 | [openai/mcp-extensions spec.md](https://github.com/openai/mcp-extensions/raw/main/docs/spec.md#deep-link-entrypoint) |
| **Picture-in-Picture (`pip`)** | `pip` | **已证实不支持** | `openai/mcp-extensions` 规范明确标注：`ChatGPT supports inline and fullscreen, but not pip.`（旧版通用 UI 指南虽有提及，但协议层正式规范已明确不支持）。 | [openai/mcp-extensions spec.md](https://github.com/openai/mcp-extensions/raw/main/docs/spec.md#display-modes) |

### 2.2 与 Antigravity 入口及多视图实例隔离的差异
- **入口字段差异**：现有 [mcp-apps.mjs](file:///E:/ai/MattSkillsPanel/.github/extensions/matt-local-panel/mcp-apps.mjs#L276-L281) 使用的是 `'com.google.antigravity/ui': { entrypoints: [{ type: 'aux_pane', title: PANEL_ENTRY_TITLE }, { type: 'global', title: PANEL_ENTRY_TITLE }] }`。OpenAI 宿主不识别 `com.google.antigravity/ui` 及 `aux_pane`，对应映射为 `"openai/ui": { entrypoints: [{ type: "thread" }, { type: "global" }] }`（标题取工具 `title` 或页面 `document.title`）。
- **实例隔离机制**：
  - **已证实支持**：每个渲染的 widget 实例拥有独立的 iframe 沙箱上下文、独立的 `widgetState`（`window.openai.widgetState` / `setWidgetState`），宿主在工具结果 `_meta` 中下发 `_meta["openai/widgetSessionId"]` 标识当前挂载实例；且每个会话的 `thread` 入口彼此独立。
  - **需注意的接口缺口**：OpenAI 的 `global`/`thread` 入口协议规定宿主触发时只传空参数 `{}`，不会主动注入类似 Antigravity 的自定义 `instanceId`。而现有 `mcp-apps.mjs` 的 `panel_get_session`、`panel_select_root` 等内部工具强依赖 `instanceId` 参数。迁移时需由前端在挂载时自行生成/复用客户端侧 `instanceId`（优先读取 `_meta["openai/widgetSessionId"]` 或在内存生成 `crypto.randomUUID()`），再透传给后端 `panel_*` 工具。
  - **官方文档未明确 / 需实机验证**：Codex 桌面端视图是否支持像 Antigravity 那样将 `thread` 侧栏标签**跨会话持久固定（pinned）**，以及 `global` 全屏视图内发起 `ui/update-model-context` / `ui/message` 时「global entrypoint's thread」在 Codex Desktop 中的实际绑定行为（`docs/spec.md` 仅概括性说明会发往该全局入口关联的会话）。

---

## 3. 协议握手与 `_meta` 差异（对照 `mcp-apps.mjs`）

### 3.1 `initialize` 阶段 `capabilities.extensions`
- **已证实支持**：
  - SEP-1865 规定客户端在 `initialize` 的 `params.capabilities.extensions`（或在 `2026-07-28` 协议中随 `server/discover` / per-request `_meta["io.modelcontextprotocol/clientCapabilities"]`）声明：
    ```json
    {
      "io.modelcontextprotocol/ui": {
        "mimeTypes": ["text/html;profile=mcp-app"]
      }
    }
    ```
  - `openai/codex` 源码 [client_capabilities.rs](https://raw.githubusercontent.com/openai/codex/main/codex-rs/codex-mcp/src/client_capabilities.rs) 与 [mcp.rs](https://raw.githubusercontent.com/openai/codex/main/codex-rs/protocol/src/mcp.rs) 已证实：`codex-mcp` 在其信任白名单中明确包含 `MCP_APP_UI_EXTENSION_ID`（`"io.modelcontextprotocol/ui"`），并原样透传给下游 MCP Server（另同时支持 `openai/elicitation`、`openai/form`、`openai/standard-form-input`）。
  - 对照现有 [mcp-apps.mjs](file:///E:/ai/MattSkillsPanel/.github/extensions/matt-local-panel/mcp-apps.mjs#L67-L87)：`clientSupportsMcpApps(initializeParams)` 已检测 `capabilities.extensions['io.modelcontextprotocol/ui']` 并校验 `mimeTypes` 包含 `'text/html;profile=mcp-app'`（或未提供 `mimeTypes`），**与 Codex/ChatGPT 当前标准握手完全兼容**。
  - **潜在演进风险（需关注）**：若未来桌面端对本地 Server 默认启用 MCP `2026-07-28` 协议（当前 `codex-rs` 已有 `McpProtocolMode::V20260728` 分支），客户端能力可能不再仅在 `initialize` 出现，而会出现在每次请求的 `params._meta["io.modelcontextprotocol/clientCapabilities"]` 中（参见 `openai/codex` `app-server/README.md` 与 `github/github-mcp-server#3836`）。当前 `mcp-apps.mjs` 仅在 `initialize` 时判定是否注册 UI，未来若切换至 `2026-07-28` 需兼容无会话能力探测。

### 3.2 工具描述符 `_meta` 与 `visibility: ["app"]`
- **已证实支持**：
  - `_meta.ui.resourceUri`：OpenAI 官方标准字段，`_meta["openai/outputTemplate"]` 仅作为向后兼容别名（无需新代码专门依赖）。
  - `_meta.ui.visibility`：OpenAI 官方文档明确支持默认值 `["model", "app"]`，且 `codex-rs` 源码 [tool_catalog.rs](https://raw.githubusercontent.com/openai/codex/main/codex-rs/codex-mcp/src/connection_manager/tool_catalog.rs) 的 `tool_is_model_visible()` 已实装过滤逻辑：
    - 当工具声明 `_meta.ui.visibility: ["app"]`（不包含 `"model"`）时，`capture_binding_for_model` **不会将该工具暴露给模型**，但仍保留在内部 `calls` 映射表中供应用/宿主调用。这直接保护了现有 `mcp-apps.mjs` 的 18 个 `APP_ONLY_META` 内部工具不污染模型上下文。
    - OpenAI 的 `_meta["openai/widgetAccessible"]`（布尔值）和 `_meta["openai/visibility"]`（`"public"`/`"private"`）仅用于旧版兼容；新项目应继续使用 `_meta.ui.visibility`。
- **需补充的 OpenAI 专有字段**：
  - 若需在 ChatGPT/Codex 桌面端提供静态侧栏/面板入口，需在 `open_panel._meta` 增加：
    ```json
    "openai/ui": {
      "entrypoints": [{ "type": "thread" }, { "type": "global" }]
    }
    ```
  - 可选增强体验字段：`_meta["openai/toolInvocation/invoking"]` / `_meta["openai/toolInvocation/invoked"]`（≤64 字符的运行/完成提示文案）。

### 3.3 UI 资源 `_meta`（`ui.csp`、`ui.domain`、`prefersBorder`、`availableDisplayModes`）
- **已证实规则**：
  - **`_meta.ui.csp`**：若省略 `ui.csp`（现有 `mcp-apps.mjs` 省略了此字段），SEP-1865 要求宿主执行最严格默认策略：`default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'self'`。对纯单文件内联 HTML（无外网请求、无外部 CDN）是可运行的；若未来调用 `window.openai.openExternal` 则必须在兼容键 `_meta["openai/widgetCSP"].redirect_domains` 中列白名单（标准 `_meta.ui.csp` 不含 `redirect_domains`）。
  - **`_meta.ui.domain`**：本地直接配置/私有测试时可省略（`chatgpt-ui.md` 指出 Codex Desktop 使用基于注册的沙箱 origin）；但**若要向 OpenAI Plugin Directory 提交含 UI 的插件，`_meta.ui.domain`（或兼容键 `openai/widgetDomain`）为必填项**。
  - **`_meta["openai/ui"].availableDisplayModes`**：建议在 `resources/read` 返回内容的 `_meta` 中声明 `["inline", "fullscreen"]`（若从 `thread`/`global` 入口打开，宿主也会使用 `fullscreen` 或侧栏面板模式，声明此字段可避免先闪现 inline 占位再切全屏）。
  - 出处：[chatgpt-ui.md](https://developers.openai.com/plugins/build/chatgpt-ui.md)、[reference.md](https://developers.openai.com/plugins/reference.md)、[SEP-1865 apps.mdx](https://raw.githubusercontent.com/modelcontextprotocol/ext-apps/main/specification/2026-01-26/apps.mdx)

---

## 4. 宿主交互与权限边界

| 能力点 | 结论分级 | 详述与一手依据 |
|---|---|---|
| **1. iframe 内剪贴板写入（`clipboardWrite` 与降级）** | - 直接写入：**已证实不支持**<br>- `app`-only 工具降级：**后端机制已证实支持，Windows 桌面端 UI 桥接需实机验证** | • OpenAI 安全规范 [security-privacy.md](https://developers.openai.com/plugins/guides/security-privacy.md) 明确规定 widget iframe **无法访问 `navigator.clipboard`**（同 `alert`/`prompt`/`confirm` 一并禁用）。<br>• [openai-apps-sdk-examples#236](https://github.com/openai/openai-apps-sdk-examples/issues/236)（2026-09-13）实测即使资源声明 `permissions: { clipboardWrite: {} }`，用户点击触发 `navigator.clipboard.writeText()` 仍抛出 `NotAllowedError`。<br>• **降级方案**：`mcp-apps.mjs` 已有 `panel_write_clipboard`（`visibility: ["app"]`，由本地 Node 进程写系统剪贴板）。`codex-rs` 源码证实保留非 model 工具在 `calls` 中，但需在 Windows Codex Desktop 实机验证 iframe 通过 `tools/call` 调用 `app`-only 工具是否畅通且无过度弹窗；前端同时应保留选中文本框 + `Ctrl+C` 兜底。 |
| **2. 浅/深色主题同步** | - 协议与变量机制：**已证实支持**<br>- Windows Codex Desktop 实际下发完整性：**需实机验证** | • SEP-1865 与 [chatgpt-ui.md](https://developers.openai.com/plugins/build/chatgpt-ui.md) 定义了 `ui/initialize` 返回 `hostContext.theme`（`"light" \| "dark"`）与 `hostContext.styles.variables`（标准化 `--color-*` / `--font-*` CSS 变量），并在切换主题时推送 `ui/notifications/host-context-changed`。<br>• OpenAI 同时提供 `window.openai.theme` 及 `openai:set_globals` 事件兼容层（见 [reference.md](https://developers.openai.com/plugins/reference.md)）。<br>• 需在 Windows Codex Desktop 实机核对宿主在切换浅/深色主题时是否完整下发 `hostContext.theme` 与 `styles.variables`。 |
| **3. 点击打开本地文件** | - 协议能力：**已证实有 OpenAI 专有扩展支持（Desktop）**<br>- Windows 实际打开方式（宿主内预览 vs 外部编辑器）：**需实机验证** | • [openai/mcp-extensions spec.md](https://github.com/openai/mcp-extensions/raw/main/docs/spec.md#opening-local-files) 明确 Desktop 端支持 `openai/files/open` 方法（当 `ui/initialize` 返回 `hostCapabilities.experimental["openai/files"]: {}` 时可用），入参为 `{ path: "<绝对文件路径>" }`（非 `file://` URI）。<br>• 标准 `ui/open-link`（或 `window.openai.openExternal`）仅面向安全校验后的外部 HTTP(S) 链接，不能用于打开本地 `file://` 路径。<br>• 现有 `mcp-apps.mjs` 提供 `panel_resolve_file` / `panel_resolve_doc` 返回 `{ filePath, uri }`：在 OpenAI 宿主应特性检测 `hostCapabilities?.experimental?.["openai/files"]`，调用 `openai/files/open` 并传入 `filePath`（如 `E:\...`），而非 `uri`（`file:///...`）。需实机验证 Windows 下 `.md` 是否可在 Codex 侧栏文件预览器打开或存在路径格式要求。 |
| **4. 当前工作区路径传递（`roots/list` vs `cwd`）** | - `roots/list`：**已证实不支持**<br>- `cwd`：**已证实依赖注册方式且插件默认不传工作区** | • **不支持 `roots/list`**：检查 `openai/codex` 源码 [logging_client_handler.rs](https://raw.githubusercontent.com/openai/codex/main/codex-rs/rmcp-client/src/logging_client_handler.rs) 可确认 Codex `ClientHandler` 未实现 `list_roots`（[apify/mcp-client-capabilities](https://github.com/apify/mcp-client-capabilities) 亦标为 `Roots: ❌`），无法响应 `roots/list`。<br>• **`cwd` 行为分化**：<br>  1) 若通过 **`config.toml` `[mcp_servers.<id>]`** 配置且不写 `cwd`，Codex 以会话 `config.cwd` 启动子进程（[mcp_runtime.rs](https://raw.githubusercontent.com/openai/codex/main/codex-rs/core/src/session/mcp_runtime.rs)、[openai/codex#63713](https://github.com/openai/codex/issues/63713)），但多项目会话切换时已启动的复用连接不会自动切 `cwd`。<br>  2) 若通过 **Agent Plugins `mcp.json`** 分发（[agent_plugin_config.rs](https://raw.githubusercontent.com/openai/codex/main/codex-rs/codex-mcp/src/agent_plugin_config.rs)），省略 `cwd` 时**默认以 `${PLUGIN_ROOT}`（即 `~/.codex/plugins/cache/...`）作为 `cwd`**，且禁止 `cwd` 指向插件外部目录。<br>• **设计启示**：Matt Panel 插件的 `stdio` MCP Server 不能依赖 `process.cwd()` 或 `roots/list` 自动发现项目，必须保持现有 `open_panel({ root })` 显式传参 + 最近工作区/目录选择器回退链，并配合 Skill 指导模型在需要时传 `root`。 |

---

## 5. 需在 Windows 客户端实机验证的空白项清单

由于以下行为依赖 ChatGPT/Codex Desktop 闭源 Electron 宿主渲染层与 Windows 沙箱的运行时实现（未在 `openai/codex` 开源 Rust 核心中完全公开），在定夺最终 UI 路线前需安排 Windows 实机 PoC 验证：

1. **本地插件 + `stdio` MCP Apps 沙箱渲染稳定性**：在 Windows ChatGPT/Codex Desktop（含最新正式版）通过本地 `.agents/plugins/marketplace.json` 安装极简 `stdio` 测试插件，验证是否稳定渲染 `ui://` 资源、是否复现 `#47512`（`ERR_UNEXPECTED -9` / 20s handshake timeout）以及 `#38754`（子进程重复派生）。
2. **`thread` / `global` 静态入口在 Codex 视图中的实际可见性与 `{}` 调用**：验证 `_meta["openai/ui"].entrypoints: [{ type: "thread" }, { type: "global" }]` 在 Codex 视图的会话面板与主侧栏中是否正常出现并打开，以及 `global` 全屏入口是否支持持久跨会话工作。
3. **iframe 内调用 `app`-only 工具（`visibility: ["app"]`）与系统剪贴板降级**：验证前端通过 MCP Apps `tools/call` 调用 `panel_write_clipboard` 等 `app`-only 工具时，Codex Desktop 是否顺畅转发给本地 `stdio` Server、是否每次触发人工审批弹窗。
4. **`openai/files/open` 实机行为与 Windows 路径格式**：验证 `ui/initialize` 的 `hostCapabilities.experimental["openai/files"]` 是否在 Windows Codex Desktop 中广告，以及传入 Windows 绝对路径（`E:\...\file.md`）时的打开体验（内置预览 tab 还是系统默认程序）。
5. **浅/深色主题同步与环境变量**：验证 Windows Codex Desktop 切换系统/应用主题时，`hostContext.theme`、`hostContext.styles.variables` 与 `ui/notifications/host-context-changed` 的实际下发内容。
