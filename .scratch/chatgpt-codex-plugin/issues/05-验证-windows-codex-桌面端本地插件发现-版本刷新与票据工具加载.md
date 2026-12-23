# 05: 验证 Windows Codex 桌面端本地插件发现、版本刷新与票据工具加载

Type: prototype
Status: resolved
Label: wayfinder:prototype
Blocked by: 03
Assignees: agent
Updated: 2026-12-23 21:35:48

## Question

按 [03 的核心决定](03-定夺插件核心形态-mcp-工具命名与配套操作-skill-边界.md) 和 [01 调研 §5](../research/01-codex-desktop-plugin-and-mcp-skill-spec.md)，用可丢弃的最小插件验证个人级本地插件市场能否完成首次发现和升级，并区分同步成功与宿主实际加载成功。

1. 记录 Windows 和桌面端版本、首次添加入口、图标与 MCP 开关，验证不依赖 CLI 的注册流程。
2. 对比同版本改内容与递增版本后重启的实际加载结果，用可观察的版本标志核对缓存刷新及插件数据目录延续情况。
3. 检查含空格路径的变量展开、四个 issue_* 工具的实际名称和操作 Skill 可见性，在经确认的隔离工作区核实沙箱读写与审批行为。

记录复现步骤、预期、实测差异与清理结果，保留用户已有配置和数据。面板 UI 渲染与交互验证由 04 决定。

## Answer

维护者已确认定版并负责下游复核。以本节为准，后文是分轮实测记录。目标环境为 Windows 10.0.26300.0、OpenAI.Codex 26.1218.5643.0。

### 定版样本与范围

以 [05-C / 0.5.1](../prototype%2005/05-C/matt-panel/plugin.json) 和[个人市场清单](../prototype%2005/marketplace.json) 复现。插件入口 dist/mcp-server.mjs 的 SHA-256 为 f125ec63024118919e00ae396504445cdbc9945a6fd1933438d03adeee346e6e。样本引用本机仓库，复测前重建下文所列隔离 root。05-A 和 05-B 仅作刷新对照，探针、临时市场名、测试图标样式、硬编码路径与禁用 UI 的包装代码不进入产品。

1. 个人源放在 %USERPROFILE%/.codex/plugins/matt-panel，市场条目合入 %USERPROFILE%/.agents/plugins/marketplace.json，以 %USERPROFILE% 为本地市场根在 Codex 配置显式注册，保留已有配置。仅复制文件、依赖 HOME 自动发现、直接写安装缓存均不作为交付方案。
2. 首次在插件市场搜索 Matt Panel 并手动安装。对照市场来源与插件数量、搜索安装、输入框插件名和图标、启用状态。无需 CLI 完成注册与安装。MCP 开关具体位置、是否手动切换、用户侧审批弹窗未观察，不规定具体控件或免审批承诺。
3. 内容变化时递增版本并提示完全退出重开。分开报告源同步成功与宿主实际加载，后者核对实际 MCP 返回的版本标识、Skill 和缓存。0.5.0 同版改 B 后重启仍运行 A，升至 0.5.1 重启后运行 C。仅重启同版、只看市场或缓存、默认要求手动升级或重装均不采纳。
4. 规格和实施票对照首次安装、同版重启、升版重启三态。复核四工具名称及隔离读写、issue-operations 可见性、含空格参数、升级后的数据目录和原标记延续。以各态行为一致为还原标准，不要求沿用测试 UUID。面板交互另由 [06](06-验证-windows-codex-桌面端对现有-matt-panel-的加载与宿主交互.md) 验证。

### 清理与结论

已完成并清理。桌面卸载接口失败，客户端自带 CLI 初次卸载提示无法分离缓存，停止仅属于原型的 Node 进程后卸载并注销市场成功。CLI 仅用于清理。已核对临时源、清单、缓存、数据探针及隔离测试工作区均已移除，扣除测试项后的 TOML 配置与清理后完全一致。保留仓内 A/C 复核样本。后续卸载遇目录占用应提示释放对应服务，不强删缓存。

## 分轮记录（历史状态）

### 验证进度 · 05-A（claimed，待桌面首次发现）

复用 [01 调研 §5](../research/01-codex-desktop-plugin-and-mcp-skill-spec.md) 的安装与缓存预期，桌面入口、刷新和审批仍需本机观察。按 [ADR 0012](../../../docs/adr/0012-codex-plugin-identity.md) 做实验，无产品改动。

- 固定基线为 [prototype 05/matt-panel/plugin.json](../prototype%2005/matt-panel/plugin.json) 和[个人市场样本](../prototype%2005/marketplace.json)，版本 0.5.0，标记 05-A。入口 dist/mcp-server.mjs 的 SHA-256 为 A6AF38B48047C6ACF19147A4832C0CBB683AADD4A8BC0529048F40649FAF25DB。原型引用本机 E:/ai/MattSkillsPanel 的 Matt 服务，仅开放四工具，仅允许已确认的隔离 root `E:/ai/MattSkillsPanel/.scratch/chatgpt-codex-plugin/prototype 05/workspace`，不验证面板 UI。
- Windows NT 10.0.26300.0，OpenAI.Codex 安装包 26.1218.5643.0。USERPROFILE 为 C:\Users\eastwell，HOME 为 D:\work\Workspace\SPB_Data。两处初查均无个人清单和同名源。只在前者新建 .agents/plugins/marketplace.json（Matt Probe 05）及 .codex/plugins/matt-panel，6 个文件逐一比对一致。未调用 Codex CLI，未改 config.toml 或缓存。当前会话无原生 matt 工具，维护本票通过项目 Matt MCP stdio。
- 本地对照已通过。手传含空格脚本、数据目录和独立 space probe 参数，依次 issue_create → issue_list → issue_get → issue_patch → issue_get，隔离 feature=smoke05、kind=map，读回 Windows smoke A verified，五次启动标记相同。此结果仅证明 Node 直连，不证明桌面发现、变量展开或审批。

### 继续实测与移交

1. 先看「插件」来源和「添加」能否直接选本地目录，记录重启前后 Matt Probe 05、青绿色白 M、安装入口和 MCP 开关。若 C 盘未发现，先排查 HOME 分歧，避免双注册。
2. 安装后在新会话查 $matt-panel:issue-operations 与四个实际工具名。用上述 root 读 smoke05 地图，记录 probe.build、base、cwd、space、data、marker，再用独立测试对象验证四工具和审批。只有桌面返回的标记可作宿主基线。
3. 保留 A 样本，依次在个人源改为同版本 05-B、升版 0.5.1 的 05-C，每轮完整退出重开并新会话复测，分列源、缓存、实际工具、Skill 和数据标记。预期同版可能仍为 A，升版应见 C 且数据标记不变。若需手动更新或重装，另记步骤。
4. 尚无用户点头的交互或定版。直连、清单复制、仅看到图标均不算加载成功，B/C 尚未执行。后续仅移交维护者确认的入口、刷新和工具状态，实施时逐项对照并由同一维护者复核。实验未清理，结束后卸载原型，只移除本次新增且未被其他用途修改的源、市场条目、测试标记和隔离数据，保留已有配置与数据。

### 05-A 第二轮 · USERPROFILE 显式注册（claimed）

维护者反馈完全退出重开后仍看不到插件。第一轮仅放置个人市场清单和源文件，未能在本机确认自动发现。按维护者指定继续使用 USERPROFILE，未写 D 盘。对照本机 workflow-agents-local 的注册方式，仅向 %USERPROFILE%/.codex/config.toml 追加 [marketplaces.matt-probe-05]，source_type 为 local，source 指向 C:\Users\eastwell（沿用现有扩展路径格式）。已验证原配置字节不变，TOML 仅新增该项，从配置解析至市场再到 0.5.0 的五个文件均与样本一致。未使用 CLI，未写插件启用项。

下一步完全退出重开，查看来源 Matt Probe 05 和 Matt Panel，若可见则安装并验证 05-A。暂未证明显式注册成功加载，自动发现和显式注册需分别记录。结束清理时还需核对并撤销本轮新增的市场配置段，保留其他改动。

### 05-A 第二轮观察 · 市场已发现，插件待安装（claimed）

维护者截图确认「管理插件、技能和 MCP → 市场」显示 Matt Probe 05、1 个插件，来源 C:\Users\eastwell\.agents\plugins\marketplace.json。此时已显式注册。截图中的通用图标和「升级」属于市场行，不能据此判断插件图标或安装状态。检查时未见 matt-panel 的启用配置和对应安装缓存，当前会话无 matt 工具。下一步在插件目录按来源找 Matt Panel 并安装，再核对 MCP、Skill 和 05-A 标记。尚未定版。

### 桌面实测 · 05-A 已加载，05-B 待重启（claimed）

- 维护者截图确认输入框显示青绿色白 M 和 Matt Panel。配置 matt-panel@matt-probe-05 为 enabled=true。当前会话直接获得 matt-panel:issue-operations（05-A）和 05-A 初始化指令，未另开新会话。首次安装的具体点击路径与 MCP 开关外观仍待维护者确认。
- 宿主实际暴露 mcp__matt__issue_list、mcp__matt__issue_get、mcp__matt__issue_create、mcp__matt__issue_patch。隔离 root 内 list → get 地图 → create 测试任务 smoke05/01 → get → 双摘要 patch → get，读回 05-A desktop verified，摘要一致。代理侧未被额外审批阻断，仅覆盖已授权工作区。原型限定隔离 root，本票继续经项目 Matt MCP 更新。
- probe.build=05-A，base 与 cwd 同为 `C:\Users\eastwell\.codex\plugins\cache\matt-probe-05\matt-panel\0.5.0`，space 为 `C:\Users\eastwell\.codex\plugins\cache\matt-probe-05\matt-panel\0.5.0/space probe`，data 为 `C:\Users\eastwell\.codex\plugins\data\agent-plugins\299ffcc3c339ea3e5b3cd93b4d39bb9653e4ed20a7377815241b682f1f33eb3f`，marker 为 `205444a0-40f9-44a5-9789-183625e28db7`。确认变量展开与含空格的单参数、隔离 root 可用，未覆盖用户目录名本身含空格。
- 同版对照已准备。仅将个人源 plugin.json、dist/mcp-server.mjs、skills/issue-operations/SKILL.md 的 05-A 替换为 05-B，版本仍为 0.5.0，入口 SHA-256 为 8c4a65b12882067360464b838886d2d153545e1a0aa51e6ed285beccbbfd03c1。写后缓存三文件仍与 A 相同，运行中的工具仍返回 A 和原 marker。
- 下一步完整退出重开，不点升级、不重装，先核对缓存、技能和实际 probe，再准备 0.5.1。尚未定版或清理。

### 同版重启实测 · 05-B 未加载，05-C 已同步（claimed）

维护者确认重启后，个人源 0.5.0 的清单、入口及 Skill 为 05-B，宿主 0.5.0 缓存三项仍为 05-A。四工具描述均为 A，桌面 issue_list 和 issue_get 成功，实际 probe.build=05-A，cwd、data 和 marker 与首次安装一致，隔离票仍可读。此环境下同版改内容后仅重启未刷新，不能把源文件同步成功当作升级完成。

升版对照仅更新个人源上述三文件，标记换为 05-C，plugin.json 版本改为 0.5.1，入口 SHA-256 为 f125ec63024118919e00ae396504445cdbc9945a6fd1933438d03adeee346e6e。写后仅见 0.5.0 缓存，桌面 list 仍返回 A。下一步完整退出重开，不手动升级或重装，检查缓存、Skill、工具返回值与原数据标记，再决定是否另测手动更新。尚未定版或清理。

### 升版重启实测 · 05-C 已加载（claimed，待维护者确认）

维护者确认再次重启。在同一会话复验时，安装缓存仅见 0.5.1，源与缓存的五个文件逐一相同。已留存[05-C 实测样本](../prototype%2005/05-C/matt-panel/plugin.json)，入口 SHA-256 与上节一致。Skill、初始化指令及四个工具描述均为 05-C，桌面 probe.build=05-C，base 与 cwd 均切换至 0.5.1 缓存，space 仍作为单个参数完整传入。data 与 A 完全相同，marker 仍为 205444a0-40f9-44a5-9789-183625e28db7。

隔离工作区 list 后 get 旧票读回 05-A desktop verified，再 create smoke05/02 → get → 双摘要 patch → get，读回 05-C desktop verified 且摘要匹配。数据延续仅实测了探针文件，未测面板四份偏好文件。此机观察支持内容变化时升版并完整重启。待确认首次安装细节、定版范围与清理结果。