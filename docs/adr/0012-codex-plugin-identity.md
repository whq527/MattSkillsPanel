# 12. Codex 插件沿用 Matt Panel 身份与票据工具名

Codex 插件采用 Agent Plugins 1.0.0 的根目录 `plugin.json` 与 `mcp.json`，沿用 ADR 0006 的插件名 `matt-panel`、显示名 `Matt Panel` 与 MCP server key `matt`。该格式支持 `${PLUGIN_ROOT}` 和 `${PLUGIN_DATA}`，旧版兼容清单的路径展开行为不同，同时维护两套清单会让启动行为取决于宿主选中哪一套。

服务端保留 `issue_list`、`issue_get`、`issue_create`、`issue_patch`。提示词正文沿用 Copilot 的 `matt-issue_*`，在工具说明段统一映射到 Antigravity 的 `matt-panel_matt` 和 Codex 的 `mcp__matt` 下的同名工具，Codex 扁平形式为 `mcp__matt__issue_*`。调用以宿主实际暴露的名称为准，避免为每个宿主复制工作流或破坏已有模板覆盖。

## 票据操作指引与工作流的边界

Codex 插件只分发一个 MCP 操作 Skill，支持显式调用 `$matt-panel:issue-operations` 和自动触发。它提供参数示例、工具名称映射、读写步骤和冲突处理。宿主可能省略技能描述，自动触发没有保证，因此 Codex 插件通过 MCP 初始化响应的 `instructions` 同时提供核心纪律，涵盖工作区确认、摘要校验、仅用工具写票和写后核对。

插件不加载随包的 `AGENTS.md` 或 `rules/`，操作说明也无需引入可执行的 hooks。为避免与用户定制的工作流冲突，沿用 ADR 0005、0006 的边界，保留面板只读双语目录，绝不把 27 篇 Matt Pocock 工作流作为可调用技能分发。

## 启动与数据边界

Codex 插件独占该宿主的 `matt` 注册。全局同名服务会优先于插件，因此同步时若发现生效的同名注册，停止并提示用户停用后重试，保留全局配置和其他宿主配置。

Node 通过 stdio 启动，脚本路径 `${PLUGIN_ROOT}/dist/mcp-server.mjs` 作为独立参数传递，清单路径使用正斜杠。默认工作目录是插件缓存根，Codex 调用方必须每次显式传工作区绝对路径 `root`，未确认时先询问，避免误用 ADR 0001 的进程目录缺省值。

四份面板状态默认通过 `--data-dir` 指向 `${PLUGIN_DATA}`，保留 ADR 0009 中 `MATT_PANEL_DATA_DIR` 的最高优先级。Codex 插件缺少有效数据目录时明确报错，禁止回退到升级时可能被替换的安装目录。

## 本地分发与更新

沿用 ADR 0006 的单源码约定，业务源码只在 `.github/extensions/matt-local-panel/` 维护。`codex-plugin/` 存放两份清单和操作 Skill，`scripts/build-codex-plugin.mjs` 组装并校验 `dist/codex-plugin/`，`scripts/sync-codex-plugin.mjs` 负责本机同步。根目录 `sync-codex-plugin.bat` 串联环境检查、冲突检查、构建、校验与同步，保留既有 Antigravity 命令。

将产物同步到 `%USERPROFILE%/.codex/plugins/matt-panel/`，在个人级 `%USERPROFILE%/.agents/plugins/marketplace.json` 中仅增量维护本插件条目，来源路径相对市场根写成 `./.codex/plugins/matt-panel`。通过 Codex CLI 从已注册的本地市场安装和升级，校验版本、启用状态和宿主管理的安装缓存。

同版本的文件变化可能被刷新机制跳过，因此仅当分发内容变化时递增构建版本。脚本分别报告源同步、安装缓存核验和桌面端加载状态。Windows 实测已确认首次自动安装及桌面加载。

## 2026-12-26 修订 · 票据工具命名

上文保留历史约定。现统一使用 `issue_create`、`issue_get`、`issue_list`、`issue_patch`，按宿主实际暴露的命名空间调用。服务 `matt`、Antigravity 的 `matt-panel_matt` 和 Codex 的 `mcp__matt` 保持不变。
