# 06: 验证 Windows Codex 桌面端对现有 Matt Panel 的加载与宿主交互

Type: prototype
Status: resolved
Label: wayfinder:prototype
Blocked by: 04, 05
Assignees: agent
Updated: 2026-12-23 22:09:25

## Question

按 [04 的入口与降级决定](04-定夺面板-ui-嵌入路线-协议兼容与降级策略.md) 和 [02 调研 §5](../research/02-codex-desktop-mcp-apps-ui-capability.md)，复用 05 已验证的本地插件安装路径和现有 Matt Panel 界面，在 UI 规格定稿前确认 Windows Codex 桌面端实际能承载哪些能力。

这里的 prototype 仅指可丢弃的宿主接入验证。复用现有自包含面板和本地 stdio 服务，仅为验证配置最小的 Codex 入口元数据和交互桥接。不重做界面，不预设需要调整布局，不改既有三端的交付产物。

1. 记录系统、客户端版本、插件版本、初始化能力与 MIME、资源读取和首次打开、重复打开、重载结果，检查白屏、握手超时、子进程残留及无 UI 时四个票据工具的可用性。
2. 分别验证 thread、global 空参数打开和显式 root 对话唤起，记录行内容器尺寸、滚动、遮挡及放大能力，只有复现问题才提出布局调整。
3. 用两个隔离测试目录验证两个会话和全局视图互不切换，覆盖已有视图空参、新视图历史、无历史选择目录、无效 root 以及顶栏项目显示。
4. 验证内部工具对模型隐藏且面板能调用，区分核心读取与可降级交互，记录审批频率、复制成功及拒绝后手动复制、Windows 绝对路径打开 Markdown 及失败后预览与复制路径、手动和跟随主题切换。
5. 逐项记录预期、实测、复现步骤、可用入口与降级结果，区分安装问题、宿主限制和面板缺陷，清理临时配置并保留用户已有数据。

输出可进入 UI 规格的能力清单。某个入口缺失时保留其余可用入口，仅行内可用时按实测支持放大。渲染或核心读取不可靠时保留四工具与操作 Skill，不自动启动浏览器或增设 HTTP 服务。

## Answer

维护者已凭两张实机截图确认 06-B 的两个原生入口。以下范围取代 04 中行内唤起与行内降级的约定。浏览器仍是日常入口，Codex 面板是补充，票据四工具与操作 Skill 优先级不变。后文为分轮记录。

### 复现基准与照做标准

Windows 10.0.26300.0，OpenAI.Codex 26.1218.5643.0，[06-B / 0.6.1](../prototype%2006/06-B/matt-panel/plugin.json)，[stdio 入口](../prototype%2006/06-B/matt-panel/dist/mcp-server.mjs) SHA-256 1BA9826E205309B9CE3FF24CD1A76F283C477E93EA1FE20AF4CECE2AB744D546。样本依赖本机 E:/ai/MattSkillsPanel。演示目录为其下 .scratch/chatgpt-codex-plugin/prototype 06/A，地图 demo06。卡片「06-A 项目 A」是测试数据标题，实际加载版本由缓存六文件比对及桌面初始化 build=06-B 确认。

1. **会话右侧 thread（优先）**。从右侧新标签页打开 Matt Panel，与聊天并排。对照第二张截图，独立标签标题「A - Matt 本地任务面板」，自动恢复最近工作区 A，顶栏显示 A，窄栏采用紧凑工具按钮、任务和文档页签、单列任务卡片。
2. **左侧主导航 global（宿主支持时保留）**。左侧点击 Matt Panel 打开大面板。对照第一张截图，入口直接位于「插件」与「更多」之间，不规定固定排序。无历史时可浏览目录，手选 A 后显示项目、只读扫描提示、左侧本地对象和右侧 Markdown 预览。截图中预览处于未选卡片状态。全局入口不可用不阻塞右侧入口。
3. **复核**。先在空历史全局视图选 A，再从会话侧栏打开，核对同一项目和数据、宽窄布局及无需发送消息即可操作。由本次点头的维护者复核。实施以打开位置、项目状态、可操作性和自适应布局一致为准，不要求逐像素复刻、固定宿主菜单位置或沿用测试名称。

### 证据、排除项及边界

- [桌面日志](../prototype%2006/desktop/events.jsonl) 中 B 的无 UI 声明连接可列资源，UI 连接成功读取 text/html;profile=mcp-app。两次空参 open_panel 先返回 empty，随后在目录浏览和 panel_select_root(A) 成功后返回 ready。两次 panel_get_session 使用不同实例，偏好与会话读取均成功。宿主报告右侧 placement=panel，旧 inline 不可见。server/discover 和 resources/templates/list 仍有错误，未阻止本次打开。
- **不采纳** 06-A 的发现限制、对话卡片及放大、依赖模型调用打开、另设 HTTP 或自动启动浏览器。保留既有浏览器入口。无可用 UI 时继续使用四工具和 Skill。不要将测试目录限制、诊断代码或客户端名判断照搬进产品。
- **仍需区分** 桌面入口发现与实际渲染。不能因探测连接缺少 UI 扩展就隐去桌面入口。B 是验证样本，不能证明客户端名能区分 CLI。产品需兼顾无 UI 客户端四工具、内部工具不向模型暴露及不主动推送行内卡片。
- 仅上述两态获确认。两会话与全局切换隔离只有本地模拟，未完成桌面重复打开、重载和进程退出、审批频率、复制拒绝、Markdown 外部打开与回退、主题切换等实测。不得据截图宣称这些能力通过。沿用 04 的逐项降级原则，下游实施时复核。

### 收尾状态

**已解决（resolved）**。维护者确认按两个原生入口定版，保留仓内原型、隔离 A/B 示例及实测记录。已同步 [ADR 0013](../../../docs/adr/0013-codex-panel-entrypoints.md)。本票关闭的是入口选择与移交决策，前述未实测项留给下游复核。

桌面卸载接口返回失败。按缓存路径确认并停止两个 06-B 服务后，用客户端自带 CLI 移除 matt-panel@matt-probe-06 和市场 matt-probe-06。逐项核对后移除本轮个人源与临时清单。复查 0.6.1 缓存已移除，原型 Node 进程为零。扣除两项临时注册后，清理前后解析所得 TOML 配置内容一致。手动停止进程不能证明宿主会自动回收。两个原生入口随临时插件卸载而撤下。

## 分轮记录（以下均为历史状态）

## 验证进展 · 06-A（claimed，待桌面安装）

已认领，尚未定版。维护者已同意准备原型、隔离 A/B 与临时注册，尚未确认任何桌面界面、状态或交互。下游暂不据此承诺入口或改布局。

- 复用 [02 调研 §5](../research/02-codex-desktop-mcp-apps-ui-capability.md)。协议已有依据，能否在本机渲染及转发操作只能通过目标客户端实测。
- Windows 10.0.26300.0，OpenAI.Codex 26.1218.5643.0。按 05-C 路径准备 [06-A / 0.6.0](../prototype%2006/matt-panel/plugin.json)，[桥接生成脚本](../prototype%2006/prepare.mjs) 引用本机仓库，HEAD efcbe7aa7dfbd899fba57bf0e7750e5d75b72c46。入口 dist/mcp-server.mjs SHA-256 138A951C3391E6A3CA92B873DFED1648EB44363C9FB3BB442E425AB64E17DBCD，app.html SHA-256 A727EC8DBD0F2AA781B68AF014411BA87F2ABC1750D674EE1E0AA00CC77D8A48。仅允许 E:/ai/MattSkillsPanel/.scratch/chatgpt-codex-plugin/prototype 06 下 A、B 两个工作区，均通过 Matt MCP 建立 demo06 地图。control 与 desktop 分开记录数据。探针日志、路径限制、标题提示、临时市场名不进产品。
- [本地 stdio 对照](../prototype%2006/control.mjs) 预期按能力开放 UI，实测无扩展或 text/plain 均为四工具，已用无 UI 服务创建并读回 A/B。标准扩展未列 MIME 时 30 个工具，其中 25 个标为 app-only；显式 text/html;profile=mcp-app 时读回 ui://matt-panel/app.html 与样本一致。显示模式字段已修正至 openai/ui 并复查 inline 优先。模型侧过滤、真实握手和渲染未验证。
- 首轮空历史 open_panel({}) 返回 empty，依次用三个模拟 instanceId 打开 A、B、空参，得到 A、B、最近的 B；再空参读取第一视图仍是 A。显式 A 返回 ready，越界路径被原型拒绝。复跑已带历史。仅证明服务端对照，未证明真实视图生命周期、无效路径提示或选择器可用。
- USERPROFILE 下已新增 .codex/plugins/matt-panel、.agents/plugins/marketplace.json 和 config.toml 的 marketplaces.matt-probe-06，源文件与样本核对一致，原配置 SHA-256 f87b12afbddc9a90a86d384ca37e63ac802b7c2233b3545ccfa82adddda6bc34，原字节保留。尚未观察到桌面加载，未清理，勿重复注册。

### 下一步与移交边界

1. 维护者完整退出重开桌面端，在插件市场搜索 Matt Panel，核对 Matt Probe 06 / Prototype 06-A 并安装。先不传 root，观察 thread/global 首次空参。核对 desktop/events.jsonl、实际工具与缓存，再用 A 显式唤起。
2. 按 Question 逐项记录首次、重复、重载及两个会话和全局视图，记录行内尺寸和放大、审批、复制成功与拒绝、Markdown 打开与回退、主题及进程退出。未测项均待验证，不据缺失日志判定宿主不支持。
3. 维护者点头后补 Answer，逐项列入选与排除项、下游对照状态、还原标准和原确认人复核要求，清理本轮临时项并核对原数据，最后更新地图。当前不采纳重做界面、自动开浏览器或另设 HTTP 服务。

### 桌面安装与能力协商 · 06-A（claimed，待首次打开）

维护者确认已安装。缓存 matt-probe-06/matt-panel/0.6.0 六个文件逐一与样本一致，issue-operations 已加载。安装后查看 [桌面事件](../prototype%2006/desktop/events.jsonl)，首批 5 个 codex-mcp-client 连接均在 server/discover 返回错误后完成 initialize（2025-06-18）。其中 4 个未声明 UI，列出工具后已见 EOF；另一个 PID 37312 声明 io.modelcontextprotocol/ui，MIME 包含 text/html;profile=mcp-app 和 text/html+skybridge。不能据单个无 UI 连接判定桌面不支持面板，也不能据 EOF 判定进程残留测试通过。

当前模型实际可见四个 issue_* 和 open_panel，25 个 panel_* 均未暴露。通过桌面插件显式传隔离 A 的绝对 root，issue_get(demo06, map) 读回「06-A 项目 A」，日志对应 UI 连接。此时还没有 resources/read 或面板历史。下一步先看会话和全局入口空参首开，再显式唤起 A。未定版，保留临时配置。

### 会话入口查找与对话空参首开 · 06-A（claimed）

维护者在当前会话侧栏或新建标签菜单未找到 Matt Panel，先记 thread 未找到，global 未核实。此前日志无 open_panel 或 resources/read。改从本对话调用 open_panel({})，未选目录、无面板历史。预期显示目录选择。实际返回 empty、root=null、needsWorkspaceSelection=true。PID 37312 在 13:50:26 UTC 两次成功读取 text/html;profile=mcp-app，约 2.7 秒后 panel_get_ui_preferences 和 panel_get_session 均成功，视图 081b811e-6b54-4746-beea-66b89fc7893b，随后才记录 open_panel 返回。说明应用脚本已执行，模型隐藏的内部工具可经面板调用。两次读取不等于用户打开两次。可见位置、选择器、审批及布局等待维护者确认，再用隔离 A 显式唤起。

### 维护者反馈 · 收窄界面范围（claimed）

维护者确认对话中出现可操作界面，且只需自定义侧边面板。行内渲染与应用内部调用已验证，未确认具体控件或每项功能。行内卡片不作为获选界面，不以行内可用判定本票通过，暂停行内尺寸和放大适配。已复核安装缓存确有 thread 和 global 两项声明。02 笔记缺当前 Windows 宿主实际显示入口的条件，需补查并确认目标侧栏位置。暂不沿用 04 中多入口同时交付的假设，待定版后同步地图与 ADR 0013。

### 侧栏实景与对照假设（claimed）

维护者截图标出左侧「更多」和会话右侧「新标签页 → 打开」。后者可见 Codex Context viewer（离线版）、侧边聊天、变更、终端，当前四项中没有 Matt Panel。截图未展开左侧「更多」或右侧「…」，不据此判定二级菜单缺失。宿主另报告当前 Matt Panel placement=inline。

[06 侧栏入口补查](../research/06-codex-sidebar-entry.md) 确认 thread 与 global 可并列声明，官方资料未说明 Windows 的具体菜单显示条件。已安装的 context-viewer-offline 1.10.0 在 mcp.mjs 无条件列出面板工具与资源，入口仅 app 可见、只声明 thread。06-A 在无 UI 探测连接不列入口且 resources/list 曾返回错误。优先隔离验证发现条件，暂不认定因果。

### 维护者确认的使用范围（以本节为准，claimed）

日常主入口是已有浏览器页面，保持现有打开方式和体验。Codex 内展示仅作补充，不要求先向 Agent 发消息。只考虑截图两处可直接点击的入口：

1. 优先验证会话右侧「新标签页 → 打开」中的 Matt Panel，点击后在右侧独立标签展开，聊天与面板并排。参照同处 Codex Context viewer（离线版）的打开方式。
2. 左侧「更多」或自定义边栏中的 Matt Panel，点击打开类似浏览器页面的大面板。有则保留，不强求，不因缺少它阻塞交付。

对话行内卡片、卡片放大、由模型唤起后再转到侧栏均不列为交付目标。不新增浏览器启动链或 HTTP 服务，不改变四个票据工具及配套 Skill 的优先级。上述范围取代先前对多入口和行内降级的预期。若两个入口都不可用，保留既有浏览器和票据工具，不用行内卡片替代。

已确认的是使用范围，尚无获选的宿主 UI 样本。下游只对照后续实际确认的入口、打开位置和项目状态，由本次确认范围的维护者复核。06-A 仅作安装、行内和协议对照。06-B 尚未同步，下一步待确认是否做发现条件对照；完成后同步地图及 ADR 0013 的相关约定并清理临时配置。

### 06-B / 0.6.1 已同步，待重启实测（claimed）

维护者同意单独验证入口发现条件。保留原始 06-A，新增 [06-B 样本](../prototype%2006/06-B/matt-panel/plugin.json)。入口 dist/mcp-server.mjs SHA-256 1BA9826E205309B9CE3FF24CD1A76F283C477E93EA1FE20AF4CECE2AB744D546。面板 HTML 与 06-A 逐字节一致，故页内标题仍可能显示 06-A，以初始化日志 build、缓存版本与入口摘要识别。两个入口、显示模式和隔离目录不变。

仅当 clientInfo.name 为 codex-mcp-client 且初始化未声明标准 UI 扩展时，B 也列出面板工具与资源。这是临时对照，客户端名无法单独证明桌面身份，不作为 CLI 或产品的定版规则。用 A/B 的 stdio 入口加 --control，依次 initialize、tools/list、resources/list、resources/read。八组本地对照均符合预期。上述缺扩展组由 4 工具变为 30 工具且可读同一 HTML；普通 control 无扩展及 Codex 仅声明 text/plain 均仍为 4 工具；兼容 MIME 的两版均返回 30 工具，含 25 个 app-only 和同一 thread/global 声明。

同步前核对个人源与 A 一致，仅更新服务入口、Skill 标记和清单，写后六文件与 B 一致。缓存仍为 0.6.0，桌面最后握手仍是 A。未改缓存或用户配置，未清理。下一步维护者完全退出并重开 Codex，先不重装，复查实际 build 和右侧「新标签页 → 打开」及其「…」、左侧「更多」中的 Matt Panel，优先点击右侧。尚未确认 B 可见或打开成功。
