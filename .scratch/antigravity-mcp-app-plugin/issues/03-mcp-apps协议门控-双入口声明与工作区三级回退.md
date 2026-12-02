# 03: MCP Apps协议门控、双入口声明与工作区三级回退

Type: task
Status: done
Label: enhancement
Blocked by: 01
Assignees: agent
Updated: 2026-12-02 22:17:07
## What to build

在既有纯 Node 零第三方运行时依赖的 MCP 服务上，增量补齐 Antigravity 所需的 MCP Apps 协议基座、`open_panel` 双入口、启动工作区三级回退链与首批只读/工作区管理应用私有工具，同时通过严格的能力门控守住 **VS Code / Copilot 默认 4 工具零影响红线**。

- **VS Code 零影响门控**：默认无参启动的 MCP 服务保持改造前行为——`initialize` 仅宣告 `tools` 能力，`tools/list` 严格仅暴露既有 4 个票据工具（`issue_create`、`issue_get`、`issue_list`、`issue_patch`），全部参数、校验与 ADR 0001/0002/0003 语义零变化。仅当以插件 UI 模式参数显式启动，或在客户端握手明确宣告支持 MCP Apps 扩展时，才开启 UI 资源与扩展工具。
- **MCP Apps 资源与元数据支持**：
  - 支持宣告 `resources` 能力与处理 `resources/list`、`resources/read`，暴露单个 `ui://` 单文件 HTML 资源（MIME 类型 `text/html;profile=mcp-app`），并在资源元数据中声明无额外边框（`prefersBorder: false`）与剪贴板写入权限（`permissions.clipboardWrite`）；
  - 支持通过可选开发期环境变量覆盖 HTML 资源路径，便于后续本地联调时重开侧边栏即热加载界面而无需重启 MCP 服务。
- **模型可见的第 5 个工具 `open_panel`**：
  - 接受可选参数 `root`，通过工具元数据将 `ui://` 资源同时注册到 Antigravity 的**侧边栏入口**（`aux_pane`）与**全页入口**（`global`），入口标题均为 `Matt Panel`；
  - 调用返回面向模型的简洁文本摘要 `content` 与面向应用的紧凑 `structuredContent`（控制体量不塞爆轨迹步骤限制）。
- **启动工作区三级自动回退链与多视图隔离**：
  - 无论是会话内传入 `root` 调用 `open_panel`，还是手动点开侧边栏/全页入口（传入空参数 `{}`），按严格顺序确定初始工作区（均须通过既有安全根校验）：
    1. 显式 `root` 参数，或当前进程工作目录中包含有效本地任务目录；
    2. 最近工作区持久化记录中最新且当前仍可访问的工作区；
    3. 均不可用时进入空工作区选择引导态，绝不静默猜测无关目录。
  - 每个视图使用独立视图实例标识访问共享业务服务，确保侧边栏入口与全页入口并开时互不串台。
- **首批应用私有工具（`visibility: ["app"]`）**：将面板初始化/获取视图快照、切换工作区、手动刷新、目录浏览与单文件全文读取封装为仅应用可见的工具（对模型隐藏、零会话上下文 Token 占用），直接复用票据 01 抽离的面板业务服务。

## Acceptance criteria

- [x] 默认模式（未启用插件 UI 标志且客户端未宣告 MCP Apps 能力）下，`initialize` 不宣告 `resources`，`tools/list` 严格仅含既有 4 个票据工具，既有票据读写测试全部通过
- [x] 插件 UI 模式或协商支持 MCP Apps 能力时，`initialize` 宣告 `tools` 与 `resources`，`tools/list` 仅向模型暴露 5 个可见工具（4 个票据工具 + `open_panel`），其余内部面板工具均标记 `visibility: ["app"]`
- [x] `open_panel` 的元数据正确宣告 `ui://` 资源 URI 以及 `aux_pane` 与 `global` 两个入口（标题均为 `Matt Panel`）；传 `{}` 与传有效/无效 `root` 均返回符合契约的文本摘要与结构化结果
- [x] `resources/list` 与 `resources/read` 返回正确的 `ui://` URI、`text/html;profile=mcp-app` MIME 类型、`prefersBorder: false` 与 `permissions.clipboardWrite` 元数据；设置开发期 HTML 覆盖环境变量后，`resources/read` 立即读取覆盖文件内容
- [x] 启动工作区三级回退链严格按「显式 `root` / 有效工作目录 → 最近可访问工作区 → 空引导态」生效，不可访问的历史路径会被自动跳过
- [x] 两个不同视图实例通过 `visibility: ["app"]` 工具并发切换不同工作区、刷新与读取文件时状态完全隔离，不互相覆盖
- [x] 运行时继续保持纯 Node 零第三方依赖，新增纯 Node 的 MCP JSON-RPC 协议测试覆盖全部上述契约，既有 23 组单测全部通过

## Comments

### agent — 2026-12-02T14:17:07.913Z

已完成实施、全量回归测试与 Standards + Spec 双轴独立代码审查，所有验收条件均已满足并关闭票据：
- 新增 `mcp-apps.mjs`：提供 `ui://matt-panel/app.html` 资源描述与实时读取（`text/html;profile=mcp-app`、`prefersBorder: false`、`permissions.clipboardWrite: {}`、支持 `MATT_PANEL_APP_HTML` 热加载覆盖）、客户端 MCP Apps 能力协商检测、`open_panel`（声明 `aux_pane` 与 `global` 入口，标题 `Matt Panel`，返回紧凑 `content` 与 `structuredContent`），以及首批 5 个 `visibility: ["app"]` 应用私有工具（`panel_get_session`、`panel_select_root`、`panel_refresh`、`panel_list_directories`、`panel_read_object`）。
- 更新 `panel-service.mjs`：新增 `resolveStartupWorkspace` 与 `openViewSession`，实现「显式 `root` / 含 `.scratch` 的 `cwd` → 最新可访问最近工作区 → 空引导态」三级回退链与按 `instanceId` 的多视图状态隔离，保持既有 HTTP `/api/*` 接口零变化。
- 更新 `mcp-server.mjs`：新增 `parseMcpServerArgs`（`--ui`/`--plugin-ui`、`--data-dir`、`--app-html`、`--root`）与有状态协议会话 `createMcpSession`，默认模式保持 4 个 `issue_*` 工具与无 `resources` 零影响；按 Standards 轴建议收敛了重复参数/快照辅助逻辑。
- 新增 `tests/mcp-apps-server.test.mjs`（8 条纯 Node JSON-RPC 协议与多视图隔离测试）；全量运行全部 26 组测试 344 pass / 0 fail / 1 skipped（既有 Windows ACL 跳过），Standards 与 Spec 双轴审查均通过。

