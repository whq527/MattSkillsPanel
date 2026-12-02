# Antigravity MCP Apps 插件化与双端并行支持

Status: closed
Label: enhancement
Updated: 2026-12-03 00:44:04
## Problem Statement

Matt 本地任务面板最初面向 VS Code Copilot Canvas 构建。虽然面板已经具备完整的本地 Markdown 任务查看、文本筛选、正文搜索、提示词模板管理与技能目录能力，并补齐了独立浏览器启动入口与独立 MCP 工具服务，但维护者当前的主力工作环境已转向 Antigravity App，仍面临三项核心痛点：

1. **会话开始前无法直接使用**：在 Copilot Canvas 模式下，画布生命周期强绑定于活跃会话，必须先发起会话后才能打开面板；独立浏览器模式则脱离工作台窗口，需要在浏览器与 Antigravity 之间来回切换。
2. **无法嵌入右侧辅助栏并开箱展示项目数据**：在 Antigravity App 中缺少原生的侧边栏入口与全页入口，无法像原生插件一样一键打开、固定在右侧辅助栏并立刻展示工作区的本地 Markdown 对象。
3. **配置分散且担心破坏 VS Code 既有工作流**：目前在 Antigravity 中需要单独维护全局 MCP 服务配置，且维护者仍需要长期保留 VS Code Copilot Canvas 与独立浏览器模式，任何 Antigravity 化改造都不能影响 VS Code 侧的现有使用、工具列表与本地测试基线。

## Solution

将 Matt 本地任务面板以**官方标准 MCP Apps** 形态打包为独立、自包含的 Antigravity 插件（`matt-panel` / `Matt Panel`），同时在工程上坚持**单一源码、三壳并行**（VS Code Copilot Canvas、独立浏览器、Antigravity App）：

- **双入口解决「会话前可用」与「右侧栏常驻」**：同一个面板视图同时注册 Antigravity App 的**侧边栏入口**（`aux_pane`，支持从 Overview / Plugins / `+` 菜单直接打开并固定标签页）与**全页入口**（`global`，可在尚未发起任何会话时从左侧 Plugins 直接打开）。
- **单源码 + 薄宿主适配层，VS Code 零影响**：前端抽离薄宿主与传输适配层，HTTP 适配器继续原样服务 Copilot Canvas 与独立浏览器，MCP App 适配器服务 Antigravity；构建期将前端打成自包含单文件 HTML 并输出干净独立的 Antigravity 插件包（同时提供一键同步到用户插件目录的能力），运行时继续保持纯 Node 零第三方依赖。既有扩展入口、HTTP 契约、默认 MCP 工具清单与既有单测保持完全向后兼容。
- **插件合一托管 MCP 服务与清晰可见性边界**：插件内单个 MCP 服务统一承载既有 4 个票据结构化读写工具与新增的打开面板入口工具（共 5 个模型可见工具），并将全部面板内部只读、检索、模板、技能目录、偏好与系统剪贴板兜底接口设为仅应用可见（对模型隐藏、零上下文 Token 占用）；插件附带最小配套规则，不打包全局工作流技能，避免与用户现有全局技能冲突。
- **克制且可靠的宿主原生交互**：所有面板宿主继续严格保持纯剪贴板交付（复制提示词与加载技能命令），不接入直接发送或上下文胶囊，同时在 MCP App 沙箱拦截浏览器剪贴板时自动降级调用本地应用私有工具写入系统剪贴板；打开本地 Markdown 文件在侧边栏入口中优先留在 Antigravity 侧边栏预览；启动时按三级自动回退链定位项目数据；用户可写状态与界面偏好持久化至插件数据目录，升级插件不丢失。

## User Stories

### 一、Antigravity 入口、启动与项目定位

1. 作为 Antigravity App 用户，我想把 Matt 本地任务面板作为一个标准 Antigravity 插件启用与关闭，以便用单一开关统一管理面板与本地票据工具。
2. 作为 Antigravity App 用户，我想在右侧辅助栏的 Plugins 或新建标签页菜单中直接看到并打开「Matt Panel」侧边栏入口，以便无需先向 Agent 发送消息就能开始浏览项目任务。
3. 作为 Antigravity App 用户，我想把右侧辅助栏里的「Matt Panel」标签页固定（Pin Tab），以便在同一工作台内长期与会话并排查看规格与任务票。
4. 作为 Antigravity App 用户，我想在尚未进入任何会话时从左侧 Plugins 菜单直接打开「Matt Panel」全页入口，以便在会话开始前宽屏浏览并筹备需求。
5. 作为 Antigravity App 用户，我想在会话中请 Agent 调用打开面板工具并传入当前项目路径时，右侧侧边栏能直接打开或就地更新到当前项目，以便省去手动切换目录。
6. 作为 Antigravity App 用户，我想在手动点开侧边栏入口或全页入口（宿主传入空参数）时，面板优先使用显式传入或有效的当前工作区路径，其次自动加载我最近一次选中的工作区，以便打开后立即可见数据而非空白页。
7. 作为首次使用插件的 Antigravity App 用户，我想在没有历史工作区且未提供有效路径时看到清晰的工作区选择引导态，以便立刻通过浏览目录或输入路径选定项目。
8. 作为同时操作多个项目的 Antigravity App 用户，我想在面板顶栏清晰看到当前正在浏览的工作区路径，并能从最近工作区列表或目录浏览器一键切换项目，以便防止跨项目看串。
9. 作为同时打开侧边栏入口与全页入口的 Antigravity App 用户，我想两个视图各自保持独立的工作区、筛选、检索与预览状态，以便两边同时对照不同项目或不同视图时互不串台。
10. 作为 Antigravity IDE 或 Antigravity CLI 用户，我想在启用同一个插件后正常使用 4 个本地票据结构化读写工具与配套规则，以便在非 UI 客户端上保持一致的票据操作能力。

### 二、提示词复制、文件打开与宿主交互

11. 作为 Antigravity App 用户，我想卡片提示词按钮、独立快捷按钮与加载技能命令继续只执行「复制提示词」到剪贴板，以便在粘贴进输入框后自行检查、修改并触发斜杠命令，绝不误发给 Agent。
12. 作为 Antigravity App 用户，我想在隔离 iframe 拒绝浏览器剪贴板写入时，面板自动降级通过本地私有工具将文本写入系统剪贴板，以便复制按钮在 Antigravity 桌面端始终可用。
13. 作为 Antigravity App 用户，我想在浏览器剪贴板与本地系统剪贴板兜底双双失败时看到明确错误提示且不被告知「已复制」，以便严格区分复制成功与失败。
14. 作为 Antigravity App 用户，我想在侧边栏入口中点击打开本地 Markdown 文件时，优先直接在 Antigravity 右侧辅助栏的新文件标签页中打开预览，以便不必切出窗口到外部编辑器。
15. 作为 Antigravity App 用户，我想在全页入口（无侧边栏）或宿主不支持侧边栏文件预览时，点击打开 Markdown 文件得到清晰回退行为或提示，而不是静默无响应。
16. 作为 Antigravity App 用户，我想在面板里点击打开工作区目录时仍能调起系统文件管理器定位该项目，以便快速查看本地文件。

### 三、全量功能对齐、外观与持久化

17. 作为 Antigravity App 用户，我想在插件面板里拥有与现有浏览器/Canvas 面板一致的全量功能（卡片列表、状态/Type/Label 筛选、文本筛选、正文搜索与高亮、自定义滚动条与命中刻度、父子分组与分别排序、子票浮动返回父票、Markdown 预览、提示词模板编辑与预览、双语技能目录与详情、工作区浏览与最近工作区管理），以便彻底替代独立浏览器窗口。
18. 作为 Antigravity App 用户，我想在较窄的右侧辅助栏中沿用既有的窄版面响应式布局，并在需要宽屏时用宿主最大化或全页入口查看，以便窄栏和宽栏都清晰易读。
19. 作为 Antigravity App 用户，我想在外观主题设为「跟随宿主」时，面板自动适配 Antigravity 的浅色与深色主题，并在我切换宿主主题时即时跟随变化，以便视觉与工作台融为一体。
20. 作为 Antigravity App 用户，我想我在插件中调整的字号、主题偏好、自定义提示词模板覆盖与最近工作区历史，在关闭侧边栏、重启 Antigravity 或升级插件后都不会丢失，以便不必反复重新配置。
21. 作为同时使用 VS Code 与 Antigravity 的用户，我想插件默认将可写配置保存在插件数据目录（不污染任务工作区与插件安装目录），同时允许我通过环境变量指向自定义共享目录，以便按需让两套宿主共用同一份提示词模板与最近工作区。

### 四、插件封装、工具命名与权限边界

22. 作为 Antigravity App 用户，我想插件内单个 MCP 服务同时承载 4 个票据工具与面板 UI，以便停用全局独立 `matt` 配置后只需维护一个进程和一个插件开关。
23. 作为 Antigravity App 用户，我想插件仅向模型暴露 4 个票据工具与 1 个打开面板工具，而把面板内部的所有读取、扫描、搜索、模板、技能目录、偏好与剪贴板接口对模型隐藏，以便不浪费会话上下文 Token，也防止模型误调内部 UI 接口。
24. 作为 Antigravity App 用户，我想插件自带最小配套规则说明当前命名空间下的票据工具用法与写入前确认工作区根的纪律，以便 Agent 在任意项目里都能准确找到并安全调用票据工具。
25. 作为已经自定义维护全局工作流技能的 Antigravity 用户，我想插件不强行打包全局工作流技能，以便完全避免覆盖或污染我现有的全局技能配置。

### 五、双端并行维护与 VS Code 零影响红线

26. 作为 VS Code Copilot Canvas 用户，我想本次改造后 VS Code 里的画布扩展启动、工作区绑定、文件预览、跳转 VS Code 打开文件、提示词复制与模板编辑全部与改造前完全一致，以便日常 VS Code 工作流零中断。
27. 作为 VS Code / Copilot 用户，我想直接调用原有独立 MCP 服务时，暴露的工具清单仍严格保持既有的 4 个票据工具且接口与返回契约不变，以便 Copilot 会话不受新增 UI 工具干扰。
28. 作为独立浏览器模式用户，我想通过现有启动脚本拉起本地 HTTP 服务、单服务多标签页隔离与浏览器 `localStorage` 偏好继续原样工作，以便随时保留脱机调试与浏览器兜底方案。
29. 作为仓库维护者，我想所有核心领域逻辑、界面结构与样式只有一份源码真源，以便后续迭代功能或修 bug 时只改一处即可同时覆盖 Copilot Canvas、独立浏览器与 Antigravity 插件。
30. 作为仓库维护者，我想构建脚本既能产出干净、自包含、无 Copilot 专有文件与无第三方运行时依赖的独立 Antigravity 插件目录，也能一键同步到本地 Antigravity 插件目录，以便在无额外 CLI 工具的 Windows 环境下高效构建、安装与验证。
31. 作为仓库维护者，我想开发期间可通过环境变量直接指定前端单文件 HTML 路径，使重开 Antigravity 侧边栏即可加载最新界面而无需反复重启 MCP 服务，以便缩短本地迭代反馈周期。
32. 作为仓库维护者，我想仓库既有全部自动化测试在改造后全部原样通过，且新增的 Antigravity 插件与宿主适配层也能通过纯 Node 自动化测试验证，以便持续守住双端回归基线。

## Implementation Decisions

### 1. 双端单源码与薄宿主适配层架构

- **单一源码真源**：核心领域逻辑（工作区校验与扫描、Markdown 解析、结构化读写与格式保真、动作路由与提示词模板渲染、卡片筛选与正文搜索、技能目录加载、最近工作区管理）以及前端界面模板、样式与交互控制器维持单一真源，不复制分叉代码。
- **前端宿主/传输适配接缝**：将前端目前直接依赖浏览器的五类宿主能力收口为一个薄适配器接口，由入口按运行宿主注入对应实现：
  1. **请求传输**：HTTP 模式下走既有本地 `fetch` 端点与实例标识；MCP App 模式下基于官方 `@modelcontextprotocol/ext-apps` 客户端 `App` 实例，通过 `callServerTool` 调用所属 MCP 服务的私有应用工具，并遵守并发上限与无 teardown 通知下的即时持久化要求。
  2. **剪贴板写入**：HTTP 模式沿用浏览器剪贴板；MCP App 模式先尝试浏览器剪贴板写入，失败时自动降级调用本地应用私有系统剪贴板工具（按平台写入 UTF-8 文本，Windows 下确保中文无乱码），仍失败则抛出明确错误，绝不虚报「已复制」。
  3. **打开本地 Markdown 文件**：HTTP 模式维持既有后端拉起 `vscode://` 行为；MCP App 模式在存在侧边栏能力时优先发送 `com.google.antigravity/toggle-aux-pane`（`fileView`）请求，在全页入口或宿主返回方法不存在错误时执行明确回退或提示。
  4. **界面偏好与宿主主题**：HTTP 模式维持既有浏览器本地存储读写；MCP App 模式将字号与主题偏好交由服务端持久化至插件数据目录，并在「跟随宿主」模式下应用 `hostContext` 与 `hostContextChanged` 下发的主题及宿主样式变量。
  5. **URL 同步与生命周期**：HTTP 模式维持地址栏工作区参数同步与页面离开时释放实例；MCP App 模式不依赖地址栏参数，每个视图挂载时分配独立视图实例标识，服务端按实例隔离快照、正文缓存与当前选中工作区，并配备温和的闲置实例清理策略防止长期运行内存堆积。

### 2. MCP 协议扩展与 VS Code 严格隔离

- **零运行时依赖扩展**：在既有纯 Node JSON-RPC stdio 服务基础上增量补齐 MCP Apps 所需协议能力，不引入第三方运行时 npm 依赖：
  - 支持宣告 `resources` 能力以及 `resources/list`、`resources/read`，暴露单个 `ui://` HTML 资源（MIME 类型 `text/html;profile=mcp-app`，大小远低于 10 MiB 限制），并在资源元数据中声明 `prefersBorder: false` 与 `permissions.clipboardWrite`。
  - 支持读取可选环境变量覆盖 HTML 资源内容，便于开发期关闭重开视图即热加载界面。
  - `tools/list` 支持透传工具 `_meta`（包含 `ui.resourceUri`、`ui.visibility` 与 `com.google.antigravity/ui.entrypoints`），`tools/call` 支持同时返回面向模型的纯文本 `content` 与面向应用的 `structuredContent`（对可能超 1 MiB 的大结果统一由应用私有工具按需获取，避免塞爆轨迹步骤限制）。
- **VS Code 零影响门控**：默认无参启动的 MCP 服务保持改造前行为（仅宣告 `tools` 能力、仅暴露既有 4 个票据工具）。仅当以插件模式启动参数显式开启 UI 能力，或在客户端握手明确宣告支持 MCP Apps 扩展时，才启用 `ui://` 资源、`open_panel` 与应用私有工具。
- **工具清单与可见性**：
  - **模型可见（5 个）**：既有 `issue_create`、`issue_get`、`issue_list`、`issue_patch` 全部参数、校验与 ADR 0001/0002/0003 语义保持不变；新增 `open_panel`（可选参数 `root`），声明指向 `ui://` 资源的 `aux_pane` 与 `global` 两个入口（标题均为 `Matt Panel`），无参调用 `{}` 时返回初始视图摘要，传 `root` 时校验并切换到目标工作区。
  - **应用私有（`visibility: ["app"]`）**：封装全部面板内部能力（初始化/获取视图快照、切换工作区、刷新、目录浏览、单文件全文读取、正文搜索、打开工作区目录、获取最新交接文档、读取技能目录与双语详情、提示词模板读取/预览/保存、最近工作区读取/移除、界面偏好读取/保存、系统剪贴板兜底写入），复用与 HTTP 服务相同的业务服务层，不重复实现扫描、缓存、校验或检索逻辑。
- **服务端业务层抽离**：将 HTTP 服务中的多实例状态管理、工作区扫描与正文缓存、安全路径校验、技能与模板服务抽离为传输无关的面板服务控制器，使 HTTP 路由层与 MCP 应用私有工具层共同调用同一份服务实现。

### 3. 启动工作区三级回退链

- 当面板视图初始化或 `open_panel` 被调用时，按以下严格顺序确定默认工作区（所有候选路径均须经过既有安全根校验）：
  1. 显式传入的 `root` 参数（例如会话内由 Agent 调用 `open_panel` 传入当前项目路径），或进程工作目录中存在有效本地任务目录；
  2. 最近工作区持久化记录中最新且当前仍可访问的工作区；
  3. 均不可用时进入空工作区选择引导态，用户可通过最近历史、目录浏览器或路径输入框手动选定，绝不静默猜测无关目录。

### 4. 插件清单、命名空间与数据目录边界

- **插件包结构与元数据**：独立输出自包含插件目录，包含符合 Antigravity 校验规范的 `plugin.json`（`name: "matt-panel"`、`displayName: "Matt Panel"`、版本、描述、1:1 本地矢量图标与建议提示词）、`mcp_config.json`（server key 为 `matt`，使用 `${PLUGIN_ROOT}` 与 `${PLUGIN_DATA}` 启动 `node` 并开启插件 UI 模式）、`rules/AGENTS.md`（说明 Antigravity 下通过 `matt-panel_matt` 调用 4 个票据工具及写入前向用户确认工作区绝对路径 `root`，同时不修改 Copilot 侧提示词模板约定）、`README.md` 与自包含单文件 `app.html` 及运行时纯 Node 模块与技能/模板资产。
- **不包含全局工作流技能**：插件目录不附带 `skills/` 工作流定义（仅保留面板内只读「技能目录」浏览所需的内置静态快照资产）。
- **持久化数据目录**：为模板覆盖文件、最近工作区文件与新增的界面偏好文件统一支持可配置数据目录。Copilot Canvas 与独立浏览器模式默认维持扩展自身目录不变（遵守 ADR 0004）；Antigravity 插件模式默认使用 `${PLUGIN_DATA}`，并支持显式环境变量覆盖目录，以便维护者按需与 VS Code 共享配置。

### 5. 构建期打包与一键同步工作流

- **开发期依赖隔离**：仅在构建工具链引入 `@modelcontextprotocol/ext-apps` 与单文件打包工具（如 `esbuild`），将前端入口、全部共享纯模块、样式与模板内联为单个自包含 HTML，彻底兼容默认严格 CSP；产出的插件目录与既有扩展目录均不包含 `node_modules`，保持纯 Node 零运行时第三方依赖。
- **一键构建与同步脚本**：提供清晰的构建命令（仅产出独立自包含插件目录）与一键构建并同步命令（构建完成后将产物干净同步到本机 `~/.gemini/config/plugins/matt-panel/`，同步过程不改动仓库源码目录与 `${PLUGIN_DATA}`）。

## Testing Decisions

### 测试原则

本特性遵循仓库既有测试口径：**只验证外部可观察行为，不绑定内部私有函数或实现细节**。任何等价重构只要保持对外协议、返回契约与落盘行为一致，测试都应继续通过。不引入浏览器、无头 Chromium 或 Electron 自动化框架；界面排版与真实宿主视觉效果由人工验收清单覆盖。

### 测试接缝（2 处）

1. **接缝一（复用仓库既有最高接缝）：MCP JSON-RPC 协议分发与面板服务层**
   - 沿用现有票据工具测试与本地服务测试的模式，基于 Node 内置 `node:test` 直接向协议分发入口输入 JSON-RPC 消息，验证全部服务端外部契约：
     - **VS Code 零影响回归**：默认模式（无插件 UI 标志且未协商 MCP Apps 能力）下，`tools/list` 严格仅含既有 4 个票据工具，`capabilities` 不额外宣告 `resources`，原有读写与冲突检查行为零变化。
     - **Antigravity MCP Apps 协议契约**：插件 UI 模式下，`initialize` 宣告 `tools` 与 `resources`；`tools/list` 精确包含 5 个模型可见工具（`open_panel` 具备 `aux_pane` 与 `global` 入口及有效 `ui://` 资源 URI）与全部标记 `visibility: ["app"]` 的应用私有工具；`resources/read` 返回非空单文件 HTML、正确 MIME 类型、合理体积与 `clipboardWrite` 元数据，并验证开发期 HTML 覆盖环境变量生效。
     - **工作区三级回退链与视图隔离**：覆盖显式 `root` → 有效工作目录 → 最近工作区 → 空引导态的优先级；验证两个独立视图实例同时操作不同工作区或筛选条件时互不干扰。
     - **全量面板接口与持久化边界**：验证扫描、读取、正文搜索、目录浏览、提示词模板预览/保存、双语技能读取、最近工作区增删、界面偏好读写与系统剪贴板兜底接口的行为与 HTTP 服务一致；验证在指定插件数据目录与环境变量覆盖目录下读写正常，且绝不写入插件安装目录或任务工作区。
   - **既有回归保护**：仓库现有全部 23 个单测文件（HTTP 服务、多标签页、筛选、搜索、滚动条、模板、技能、票据工具）必须全部保持通过。

2. **接缝二（最小新增接缝）：前端宿主适配层契约与构建同步产物校验**
   - **宿主适配层契约测试（纯 Node 注入 mock 宿主/传输层）**：验证剪贴板三段链路（浏览器成功 / 浏览器被拒后降级调本地私有工具成功 / 双双失败明确报错不虚报）、打开 Markdown 文件在 `aux_pane` 与 `global`/`-32601` 下的不同处理、偏好存取与宿主主题变更同步、以及实例过期自动恢复。
   - **构建与一键同步产物测试（针对临时目标目录）**：运行构建与同步逻辑，断言产出目录自包含且完整（合法清单、MCP 配置、规则文档、矢量图标、自包含单文件 HTML、运行时脚本与静态资产），不含 Copilot 专有文件或第三方运行时依赖目录，且一键同步仅更新目标目录、不破坏源目录与已有持久化数据。

## Out of Scope

- 不在 Antigravity 中实现向当前会话输入框预填可编辑草稿（宿主无公开 API）；也不接入直接发送消息（`sendMessage`）或挂载上下文胶囊（`updateModelContext`）。
- 不为 Antigravity IDE（VS Code 壳）单独开发新的 VS Code Webview 扩展，也不为 Antigravity CLI 开发 TUI 面板。
- 不采用 Sidecar Web UI（`sidecar.json` / `sidecar_sdk`）方案。
- 不将全局工作流技能打包进本插件，也不做技能管理或跨目录技能同步。
- 不改变本地 Markdown 票据文件格式、ADR 0001/0002/0003 确立的写入根与格式保真规则，不新增文件监听或后台轮询刷新。
- 不修改 Copilot Canvas 扩展与独立浏览器模式的交互形态、快捷键或既有配置路径。
- 不在本规格阶段执行 Antigravity Marketplace 公开上架提交流程（但产物结构需符合官方插件清单与校验规范，为后续需要时留好基础）。

## Further Notes

- **领域文档与架构基线**：本规格对应的领域词条已更新至根目录 `GLOSSARY.md`（补充「面板宿主」「侧边栏入口」「全页入口」「插件数据目录」并收敛「当前会话」等词义），关键架构取舍已记录于 `ADR 0006`（Antigravity MCP Apps 双端并行支持）。
- **本机迁移提示**：插件首次安装并验证通过后，需在 Antigravity 全局 MCP 配置中停用或移除旧的独立 `matt` 条目，改由 `matt-panel` 插件的 `matt-panel_matt` 统一提供工具；该操作不影响 VS Code / Copilot 侧的既有配置。
- **人工实机验收清单（补充自动化测试）**：
  1. **Antigravity App 右侧 `aux_pane`**：会话开始前直接从 Overview → Plugins / `+` 打开「Matt Panel」；右键固定标签页；窄栏与最大化下核对卡片列表、筛选、正文搜索高亮、预览、模板编辑与技能目录；切换 Antigravity 浅/深色主题确认界面同步跟随；点击复制提示词确认剪贴板内容正确；点击打开 Markdown 文件确认直接在右侧栏打开文件预览；关闭重开后字号/主题/最近工作区与模板覆盖保留。
  2. **Antigravity App 左侧 `global`**：不进入任何会话直接打开「Matt Panel」，验证三级默认项目加载、工作区切换以及与 `aux_pane` 并开互不串台。
  3. **Antigravity 会话内工具联动**：在会话中确认模型仅看到 5 个工具（4 个票据工具 + `open_panel`），调用 `open_panel` 可切到当前项目，调用票据读写工具行为正常。
  4. **VS Code 回归核对**：打开 VS Code Copilot Canvas 与独立浏览器模式，确认面板打开、工作区加载、跳转 VS Code 打开文件、剪贴板复制、以及 Copilot 侧 `matt` MCP 4 工具全部与改造前完全一致。

## Comments

### agent — 2026-12-02T16:44:04.683Z

### 验收核对与收尾结论

本规格（`antigravity-mcp-app-plugin`）下属 9 张子票（01–08 为 `task` 已 `done`，09 为 `research` 已 `resolved`）均已完成并核对，口径以规格正文 User Stories（1–32）及各实施票验收判据之和为准。

#### 1. 逐票核对记录
- **#01**（`done`）：核对 `.github/extensions/matt-local-panel/panel-service.mjs`（传输无关服务与闲置实例清理）、`data-directory.mjs`（`MATT_PANEL_DATA_DIR` / `--data-dir` / 扩展目录）、`ui-preferences.mjs`、`prompt-templates.mjs`、`server.mjs`；测试 `tests/panel-service.test.mjs`。
- **#02**（`done`）：核对 `.github/extensions/matt-local-panel/panel-host.mjs`、`http-host-adapter.mjs`、`http-entry.mjs`、`client.js`（`startPanel(adapter)`）；测试 `tests/host-adapter.test.mjs`、`tests/markdown-server.test.mjs`。
- **#03**（`done`）：核对 `.github/extensions/matt-local-panel/mcp-apps.mjs`（`ui://matt-panel/app.html`、`MATT_PANEL_APP_HTML`、`open_panel` 双入口 `aux_pane`/`global`、5 个模型可见工具门控与 `visibility: ["app"]`）、`mcp-server.mjs`（`parseMcpServerArgs`、`createMcpSession`）、`panel-service.mjs`（`resolveStartupWorkspace` 三级回退、`openViewSession` 隔离）；测试 `tests/mcp-apps-server.test.mjs`。
- **#04**（`done`）：核对 `package.json`（仅 `devDependencies` 含 `@modelcontextprotocol/ext-apps` 与 `esbuild`）、`.github/extensions/matt-local-panel/mcp-app-host-adapter.mjs`、`mcp-app-entry.mjs`、`scripts/build-mcp-app.mjs`；测试 `tests/mcp-app-adapter.test.mjs`。
- **#05**（`done`）：核对 `mcp-apps.mjs` 11 个应用私有工具（`panel_search`、`panel_get_handoff`、`panel_open_workspace`、`panel_list_recent_workspaces`、`panel_remove_recent_workspace`、`panel_get_prompt_template_config`、`panel_get_prompt_templates`、`panel_preview_prompt_template`、`panel_save_prompt_template`、`panel_list_skills`、`panel_get_skill_detail`）与 `mcp-app-host-adapter.mjs`；测试 `tests/mcp-apps-server.test.mjs`、`tests/mcp-app-adapter.test.mjs`。
- **#06**（`done`）：核对 `.github/extensions/matt-local-panel/system-clipboard.mjs`、`mcp-apps.mjs`（`panel_write_clipboard`、`panel_resolve_file`、`panel_get_ui_preferences`、`panel_save_ui_preferences`）、`mcp-app-host-adapter.mjs`（`com.google.antigravity/toggle-aux-pane` 与 `global`/`-32601` 回退）、`styles.css`（SEP-1865 宿主主题变量）；测试 `tests/system-clipboard.test.mjs`、`tests/mcp-app-adapter.test.mjs`。
- **#07**（`done`）：核对 `antigravity-plugin/plugin.json`、`mcp_config.json`、`rules/AGENTS.md`、`assets/logo.svg`、`README.md`、`scripts/build-antigravity-plugin.mjs`、`scripts/sync-antigravity-plugin.mjs`；测试 `tests/antigravity-plugin-build.test.mjs`。
- **#08**（`done`）：核对 `panel-service.mjs`（`openWorkspaceDirectory` Windows `explorer.exe` 修复）、`index.html`/`styles.css`/`client.js`（`.directory-control` 拆分 `#directory-actions-toggle` 与 `#recent-workspaces-menu`）、`prompt-templates.defaults.json`、`sync-antigravity-plugin.bat`；测试 `tests/panel-service.test.mjs`、`tests/antigravity-plugin-build.test.mjs`、`tests/prompt-templates.test.mjs`。
- **#09**（`resolved`，调研）：已实测确认 Antigravity 宿主 `initialize` 未声明 `roots` 能力、进程 `cwd` 为插件目录；会话内同步项目由模型调用 `open_panel({ root })` 或用户在 UI 历史项目菜单切换。

#### 2. 用户故事证据覆盖（1–32）
- **故事 1–10（入口、启动与项目定位）**：`antigravity-plugin/plugin.json`、`mcp_config.json`、`rules/AGENTS.md`、`mcp-apps.mjs`（`open_panel` 声明 `aux_pane` 与 `global`，标题 `Matt Panel`）、`panel-service.mjs`（`resolveStartupWorkspace` 与 `openViewSession` 视图隔离）、`client.js`/`index.html`（顶栏路径与 `#recent-workspaces-menu`）；由 `tests/mcp-apps-server.test.mjs`、`tests/mcp-app-adapter.test.mjs`、`tests/panel-service.test.mjs`、`tests/antigravity-plugin-build.test.mjs` 验证。
- **故事 11–16（提示词复制、文件打开与宿主交互）**：纯剪贴板交付无 `sendMessage`/`updateModelContext`；三段剪贴板降级（`mcp-app-host-adapter.mjs` + `system-clipboard.mjs` + `panel_write_clipboard`）；侧边栏 `com.google.antigravity/toggle-aux-pane`（`fileView`）及 `global`/`-32601` 回退内置预览；`openWorkspaceDirectory` 拉起系统文件管理器；由 `tests/host-adapter.test.mjs`、`tests/mcp-app-adapter.test.mjs`、`tests/system-clipboard.test.mjs`、`tests/panel-service.test.mjs` 验证。
- **故事 17–21（全量功能对齐、外观与持久化）**：18 个应用私有 `panel_*` 工具复用 `panel-service.mjs`；`styles.css` 支持窄栏响应式与宿主主题实时跟随；`data-directory.mjs`（`MATT_PANEL_DATA_DIR` > `--data-dir` > 扩展目录）与 `ui-preferences.mjs` 持久化字号/主题/模板/最近工作区；由 `tests/mcp-apps-server.test.mjs`、`tests/panel-service.test.mjs`、`tests/recent-workspaces.test.mjs`、`tests/prompt-templates.test.mjs`、`tests/search-endpoint.test.mjs` 验证。
- **故事 22–25（插件封装、工具命名与权限边界）**：单进程 `matt`（命名空间 `matt-panel_matt`）仅暴露 4 个 `issue_*` + `open_panel`（5 个模型可见工具），内部工具均为 `visibility: ["app"]`；`rules/AGENTS.md` 说明 `matt-panel_matt` 用法与写前确认 `root`；构建产物根目录不含工作流 `skills/`；由 `tests/antigravity-plugin-build.test.mjs`、`tests/mcp-apps-server.test.mjs` 验证。
- **故事 26–32（双端并行与 VS Code 零影响）**：`.github/extensions/matt-local-panel/` 单源码真源；`http-host-adapter.mjs`/`server.mjs`/`launch-server.mjs` 保持 HTTP/Canvas 兼容；`mcp-server.mjs` 默认无 UI 参数仅暴露 4 个 `issue_*` 工具；`scripts/build-mcp-app.mjs`、`build-antigravity-plugin.mjs`、`sync-antigravity-plugin.mjs`、`sync-antigravity-plugin.bat` 与 `MATT_PANEL_APP_HTML` 热加载就绪；由全量 29 组单测验证。

#### 3. 交付证明与仓库检查
- **长期分支**：`master`（主实现提交 `bdf7da0d14bf49b0d2316250488e1b7001398626`，收尾与 #08/#09 增量提交 `9ce3824c8d01b3d59736a987d2ef5764b2f40f7d`）。
- **干净提交 tree 检查结果**（于 `master` @ `9ce3824` 执行）：
  - `node --test .github/extensions/matt-local-panel/tests/*.test.mjs`：29 个测试文件共 366 项用例，**365 passed，0 failed，1 skipped**（`tests/markdown-server.test.mjs:696` 既有 Windows POSIX 权限位跳过）。
  - `npm.cmd run build:plugin`（`node scripts/build-antigravity-plugin.mjs`）：通过，生成 `dist/antigravity-plugin`（79 个文件，`app.html` 622.8 KiB）。
- **遗留处置**：规格与子票无「待定/后续再说」未决事项；无临时 worktree（`git worktree list` 仅主工作区）；`/dist/` 与 `/node_modules/` 已由 `.gitignore` 忽略；工作区待提交改动已全部纳入 `9ce3824`（仅保留更早提交 `94e6a5d` 上的无关 `stash@{0}` 未动）。

