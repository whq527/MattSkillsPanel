# 03: 定夺插件核心形态、MCP 工具命名与配套操作 Skill 边界

Type: grilling
Status: resolved
Label: wayfinder:grilling
Blocked by: 01
Assignees: agent
Updated: 2026-12-23 18:31:32

## Question

基于[调研 ChatGPT/Codex 桌面端本地插件规范、安装同步与 MCP 操作 Skill 机制](01-调研-chatgpt-codex-桌面端本地插件规范-安装同步与-mcp-操作-skill-机制.md)的调研事实，拍板第一优先级（**MCP 票据服务 + 配套 MCP 操作 Skill + 本地插件打包与同步**）的全部核心设计决定：

1. **插件身份、命名与工具命名空间**：确定插件 `name`、`displayName`、MCP server key，以及提示词模板正文里既有 `matt-issue_*` / Antigravity `matt-panel_matt` 与 Codex 实际工具名之间的兼容写法。
2. **配套「MCP 操作 Skill / 规则」边界**：确定随插件分发的最小操作指引载体（Skill 还是规则，名称、触发策略、包含的票据读写纪律：显式 `root`、`digest` 乐观锁、禁止手写 `.scratch/` 与 `Updated`），并明确保证绝不打包 27 篇 Matt Pocock 全局工作流 Skills。
3. **本地 `stdio` 启动与持久化数据目录策略**：确定 Windows 路径展开、工作区根解析、与全局 `~/.codex/config.toml` 防重复策略，以及面板四份用户状态（`ui-preferences.json`、`prompt-templates.json`、`recent-workspaces.json`、`project-order.json`）在插件升级时的持久化目录和 `MATT_PANEL_DATA_DIR` 覆盖关系。
4. **仓内工程布局、本机同步工作流与领域术语**：确定仓内静态清单目录名、构建输出路径、本地 marketplace 注册/一键同步脚本形态，以及 [GLOSSARY.md](../../../GLOSSARY.md) 中对新宿主的规范称谓（并评估是否需要新增 ADR）。

## Answer

四组决定均已由维护者确认，架构取舍见 [ADR 0012](../../../docs/adr/0012-codex-plugin-identity.md)。

1. 插件采用 Agent Plugins 1.0.0 根清单 `plugin.json` 与 `mcp.json`，沿用 `matt-panel`、`Matt Panel`、server key `matt`，因旧格式不展开 `${PLUGIN_ROOT}` 且双清单存在优先级歧义，放弃兼容清单（[01 调研 §1、§3](../research/01-codex-desktop-plugin-and-mcp-skill-spec.md)、[ADR 0012](../../../docs/adr/0012-codex-plugin-identity.md)）。
2. 保留 `issue_list`、`issue_get`、`issue_create`、`issue_patch` 四个原名，提示词沿用 `matt-issue_*` 并集中映射到 Antigravity 的 `matt-panel_matt` 与 Codex 的 `mcp__matt` 下的 `issue_*`（扁平形式 `mcp__matt__issue_*`），按宿主实际暴露名调用，避免分叉模板导致用户覆盖失配（`.github/extensions/matt-local-panel/tools.mjs`、`antigravity-plugin/rules/AGENTS.md`、01 调研 §3.3）。
3. 仅分发 `skills/issue-operations/SKILL.md`，允许自动触发和显式调用 `$matt-panel:issue-operations`，由 Codex 插件的 MCP `instructions` 提供简短纪律，因技能描述可能被省略、插件不加载规则文件且无需额外执行逻辑，放弃只靠自动匹配、随包规则和 hooks（[01 调研 §4](../research/01-codex-desktop-plugin-and-mcp-skill-spec.md)、[ADR 0012](../../../docs/adr/0012-codex-plugin-identity.md)）。
4. MCP 操作 Skill 仅说明四工具、名称映射、参数示例与读写流程（每次显式传绝对 `root`、写前确认根、修改前 get 取 `digest` 作 `expectedDigest`、换正文时同传等值 `bodyDigest`、冲突重读核差、禁止强覆或手写 `.scratch/` 票据与 `Updated`、写后读回并报告失败或部分成功），为避免与用户工作流冲突绝不打包 27 篇 Matt Pocock 工作流 Skills，保留面板只读双语目录，`open_panel` 待 04 后合拢（`.github/extensions/matt-local-panel/tools.mjs`、`antigravity-plugin/rules/AGENTS.md`、地图 Notes、ADR 0001/0005/0006）。
5. Windows 用 `node` 通过 stdio 启动，独立参数传 `${PLUGIN_ROOT}/dist/mcp-server.mjs`，清单路径用正斜杠，沿用默认 cwd `${PLUGIN_ROOT}`，每次另传工作区绝对 `root`、未确认先问，避免 shell 拼接破坏含空格路径或把缓存目录当项目（01 调研 §3、ADR 0001）。
6. Codex 仅由插件注册 `matt`，同步检测到 `~/.codex/config.toml` 中存在生效的 `[mcp_servers.matt]` 时停止并提示用户停用后重试，不自动改全局配置或触碰其他宿主，避免高优先级旧服务遮蔽插件（01 调研 §2.4）。
7. `ui-preferences.json`、`prompt-templates.json`、`recent-workspaces.json`、`project-order.json` 默认随 `--data-dir ${PLUGIN_DATA}` 独立持久化，优先允许 `MATT_PANEL_DATA_DIR` 覆盖以共享，缺少有效目录时报错，拒绝回退到升级可覆盖的安装目录（01 调研 §3、ADR 0009/0011、`.github/extensions/matt-local-panel/data-directory.mjs`）。
8. 沿用 `.github/extensions/matt-local-panel/` 唯一业务源码，静态清单和操作 Skill 放 `codex-plugin/`，由 `scripts/build-codex-plugin.mjs` 组装校验 `dist/codex-plugin/`，以 `scripts/sync-codex-plugin.mjs` 同步，避免复制业务源码或改动 Antigravity 命令（ADR 0006、`package.json`、`scripts/build-antigravity-plugin.mjs`）。
9. `sync-codex-plugin.bat` 检查环境和冲突后构建校验、同步到 `~/.codex/plugins/matt-panel/` 并增量维护个人级 `~/.agents/plugins/marketplace.json` 的本插件条目，保留其他条目且不依赖 CLI，因同版本可能跳过刷新而在内容变化时递增构建版本、提示首次安装或重启，分开报告同步与加载结果，避免直接改宿主管理的缓存（01 调研 §2、`sync-antigravity-plugin.bat`、ADR 0012）。
10. 采用「Codex 桌面端」「Codex 插件」「MCP 操作 Skill」「本地插件市场」并补充 ADR 0012，区分 Windows ChatGPT 中的 Codex、分发包、票据指引与发现入口，避免把桌面验收目标与 CLI 或网页端混称（[地图 Notes](../map.md)、[术语表](../../../GLOSSARY.md)）。

## 后续验证

[05 验证 Windows Codex 桌面端本地插件发现、版本刷新与票据工具加载](05-验证-windows-codex-桌面端本地插件发现-版本刷新与票据工具加载.md) 以 03 为前置，实测发现、升级和加载行为，当前决定不代表已通过实机验证。