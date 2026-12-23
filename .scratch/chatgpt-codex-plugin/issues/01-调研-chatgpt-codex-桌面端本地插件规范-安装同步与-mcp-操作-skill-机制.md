# 01: 调研 ChatGPT/Codex 桌面端本地插件规范、安装同步与 MCP 操作 Skill 机制

Type: research
Status: resolved
Label: wayfinder:research
Blocked by: —
Assignees: agent
Updated: 2026-12-23 17:28:44

## Question

查阅 OpenAI 官方一手文档、`openai/codex` 源码/文档与 Agent Plugins 规范，核实 Windows 下 ChatGPT/Codex 桌面客户端（以及同源 Codex CLI）本地插件的完整技术事实，以支撑后续核心形态定夺：

1. **插件目录结构与清单规范**：`plugin.json`（或 `.codex-plugin/plugin.json`）的精确 schema、必填与可选字段、图标格式要求、`mcpServers`（`.mcp.json`）与 `skills` 字段写法；以及官方是否有校验命令或 schema 文件。
2. **Windows 本地安装、发现与热更新机制**：本地插件通过何种路径被桌面端「插件 → 添加」及 Codex CLI 发现（例如 `~/.agents/plugins/marketplace.json`、仓库 `.agents/plugins/marketplace.json`、`~/.codex/` 等），修改本地插件文件后如何刷新生效，以及插件内 MCP 配置与全局 `~/.codex/config.toml` 并存时的冲突/去重规则。
3. **本地 `stdio` MCP Server 运行契约**：`.mcp.json` 启动本地 `node` 进程时支持哪些路径变量/占位符（是否有类似 `${PLUGIN_ROOT}` / `${PLUGIN_DATA}` 的替换，或相对路径基准是什么？Windows 反斜杠与空格路径如何处理？子进程默认 `cwd` 是什么？）、插件内 `matt` MCP 工具在 Codex 会话中的实际命名空间规则（例如是否带前缀）。
4. **配套「MCP 操作 Skill / 规则」承载机制**：Codex 插件支持哪些向模型注入工具使用纪律的机制（插件内置 `skills/<name>/SKILL.md`、`rules/`、`AGENTS.md` 或 hooks），插件自带的轻量操作 Skill 触发方式（自动 vs 手动）、命名空间以及与用户全局 `~/.agents/skills` / `~/.codex/skills` 并存时的隔离语义。

**产出要求**：全部结论须追溯至一手官方来源并附来源链接，沉淀至 `.scratch/chatgpt-codex-plugin/research/01-codex-desktop-plugin-and-mcp-skill-spec.md`，并在本票 `## Answer` 中给出简洁结论与笔记路径。

## Answer

完整调研报告见 [01-codex-desktop-plugin-and-mcp-skill-spec.md](../research/01-codex-desktop-plugin-and-mcp-skill-spec.md)。核心结论如下：

1. **目录与清单规范**：Codex 支持 **Agent Plugins 1.0.0 可移植格式**（根 `plugin.json` 含 `$schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json"`、固定根 `skills/` 直接子目录与根 `mcp.json`，OpenAI 字段放 `extensions.com.openai`）及 **Codex 兼容格式**（`.codex-plugin/plugin.json` + `.mcp.json`）。根 `plugin.json` 存在 `extensions.com.openai` 时完全覆盖兼容清单；图标支持 PNG/JPEG/WebP/SVG（≤5 MiB、正方形 ≥48×48px）。Codex CLI **无内置 `validate` 命令**，仅提供 `codex plugin {add,list,remove,marketplace}`，校验在加载/安装时或开发者后台上传时执行。
2. **Windows 本地安装、发现与缓存刷新**：Codex 按 `HOME` → `USERPROFILE` → `dirs::home_dir()` 解析 `~`，自动读取个人 `~/.agents/plugins/marketplace.json` 与仓库 `$REPO_ROOT/.agents/plugins/marketplace.json`（`source.path` 相对 marketplace 根目录）；亦可通过 `codex plugin marketplace add <dir>` 写入 `$CODEX_HOME/config.toml`。安装时插件被整包复制至 `$CODEX_HOME/plugins/cache/<marketplace>/<plugin>/<version>/`（`local` 或 `1.0.0`），修改本地源后需重启桌面端，且受 `IfVersionChanged` 策略约束：**若未递增 `version`，自动同步不会覆盖同版本缓存**（需升版本号或卸载重装）。与 `config.toml` 同名 MCP 冲突时，`RegistrationPrecedence` 为 `Plugin < SelectedPlugin < Config`，**`[mcp_servers.<name>]` 会覆盖插件同名 server**。
3. **本地 `stdio` MCP Server 运行契约**：两种清单解析行为截然不同——**Agent Plugins `mcp.json`**（`agent_plugin_config.rs`）默认 `cwd = "${PLUGIN_ROOT}"`，支持 `args`/`env`/`cwd` 中替换 `${PLUGIN_ROOT}` 与 `${PLUGIN_DATA}` 并自动注入对应环境变量，路径禁反斜杠 `\`；而 **Codex 兼容 `.mcp.json`**（`plugin_config.rs`）**不展开 `${PLUGIN_ROOT}`**、未填 `cwd` 时不指向插件根（需显式 `"cwd": "./"`）。参数数组不经 shell 拼接故缓存路径含空格安全；Codex 会话中工具命名空间直接源自 `mcpServers` 的 `<server_key>`（**不带插件名前缀**），默认暴露为 `mcp__<sanitized_server_key>` / `mcp__<server>__<tool>`（建议 server key 用纯字母数字/下划线如 `matt`，避免连字符 `-` 在部分版本的暴露问题）。
4. **配套操作 Skill / 规则机制**：插件内通过 `skills/<name>/SKILL.md`、`onboardingSkill`、MCP `instructions` 与（仅本地手工安装的）`hooks` 注入纪律，**不支持在插件内分发 `AGENTS.md` 或 Starlark `rules/`**。Skill 支持 `@plugin` / `$plugin:skill` 显式调用与自动隐式触发；注意 **Codex CLI 0.176.0+ 默认省略技能 `description`**（除非设 `omit_skill_descriptions = false`），故技能命名需直观自描述并辅以 MCP `instructions`。插件技能带 `<plugin>:<skill>` 命名空间，与 `~/.agents/skills`、`~/.codex/skills`（已标记为 deprecated 兼容路径）同名不合并、天然隔离。

**需 Windows 客户端实机验证项**：
- Windows 桌面端「插件 → 添加」UI 弹窗是否支持直接选择本地目录，还是依赖事先写入 `marketplace.json` / CLI `marketplace add`。
- 本地开发修改插件后（不改 `version`）仅重启 Windows 桌面端是否触发缓存重拷贝。
- Windows Sandbox 开启时，从 `%USERPROFILE%\.codex\plugins\cache\...` 启动的 `stdio` Node MCP 对任意工作区 `.scratch/` 的读写权限与审批交互。
- 桌面端 UI 对 Agent Plugins 1.0.0（根 `plugin.json` + `mcp.json` `stdio`）图标与本地 MCP 开关的展示表现。