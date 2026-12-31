# Matt Panel（Antigravity MCP App 插件）

将 Matt 本地任务面板（`.scratch/` 本地 Markdown 规格/探索地图/任务票视图、提示词模板编辑器与只读双语技能目录）封装为独立、自包含的 Antigravity 插件，同时通过单个纯 Node MCP 服务（`matt-panel_matt`）提供 8 个本地票据结构化读写工具、4 个待办工具与 `open_panel` 入口工具。

> 本插件**不打包**全局工作流 `skills/`，避免覆盖或污染你在 `~/.gemini/config/skills/` 下已自定义维护的技能。

## 入口与能力

- **右侧侧边栏入口（`aux_pane`）**：可在会话开始前直接从 Antigravity 右侧辅助栏的 `+` / Plugins 菜单打开「Matt Panel」，支持右键固定标签页（Pin Tab）；在侧边栏中点击打开本地 Markdown 优先在右侧辅助栏以文件预览标签页打开。
- **左侧全页入口（`global`）**：可在尚未发起任何会话时从左侧 Plugins 菜单直接宽屏打开「Matt Panel」，与 `aux_pane` 各自维持独立的工作区与筛选状态。
- **模型可见工具（13 个）**：`issue_context`、`issue_create`、`issue_create_many`、`issue_get`、`issue_get_many`、`issue_list`、`issue_patch`、`issue_patch_many`、`todo_list`、`todo_get`、`todo_create`、`todo_patch`、`open_panel`（面板内部检索、目录浏览、模板、技能目录、偏好与系统剪贴板兜底接口全部标记 `visibility: ["app"]`，对模型隐藏、零上下文 Token 占用）。

## 构建与本机一键同步

- **Windows 双击一键同步**：直接双击仓库根目录的 `sync-antigravity-plugin.bat`，自动完成打包并镜像同步至本机 Antigravity 插件目录（`~/.gemini/config/plugins/matt-panel/`），完成后窗口会暂停以便查看结果。

也可以在仓库根目录通过命令行执行：

```bash
# 仅构建独立自包含插件目录（默认输出至 dist/antigravity-plugin/）
npm run build:plugin

# 一键构建并镜像同步至本机 Antigravity 插件目录（默认 ~/.gemini/config/plugins/matt-panel/）
npm run sync:plugin

# 同步到自定义目录（便于测试或手动检查）
node scripts/sync-antigravity-plugin.mjs --target /path/to/plugins/matt-panel
```

同步过程仅清理并更新目标插件安装目录，绝不修改仓库源码，也不覆盖或删除 `${PLUGIN_DATA}` 中保存的提示词模板覆盖、最近工作区历史与界面偏好。

## 可选环境变量

插件默认将可写状态保存在 Antigravity 分配的 `${PLUGIN_DATA}` 目录，并加载 `${PLUGIN_ROOT}/app.html`。如需覆盖：

- **`MATT_PANEL_DATA_DIR`**：覆盖持久化数据目录（存放 `prompt-templates.json`、`recent-workspaces.json`、`ui-preferences.json`）。若希望与 VS Code Copilot Canvas / 独立浏览器共享同一份自定义提示词模板与最近工作区，可将该变量指向仓库的 `.github/extensions/matt-local-panel/.data` 目录（**不要**指向 `.github/extensions/matt-local-panel` 本身，那会把状态文件写回安装目录）。
- **`MATT_PANEL_SKILLS_DIR`**：显式覆盖本机技能安装状态的探测目录。面板只列举该目录下的目录名（不读取技能正文），用于列表中的「已装／未装」徽章。
- **`MATT_PANEL_APP_HTML`**：开发期热加载开关，指向任意本地单文件 `app.html` 路径。关闭并重新打开面板标签页即可加载最新界面，无需重启 MCP 服务。

可在系统环境变量中设置，或在本机已同步目录 `~/.gemini/config/plugins/matt-panel/mcp_config.json` 的 `mcpServers.matt.env` 中临时配置。

## Antigravity 启用与停用旧独立 `matt` 配置指引

完成 `npm run sync:plugin` 后按以下步骤安全切换（**不影响 VS Code / Copilot 的 `.mcp.json` 或 `~/.copilot/mcp-config.json`**）：

1. **启用并验证插件**：
   - 在 Antigravity 的 **Customizations → Plugins** 中确认 `Matt Panel`（`matt-panel`）已发现并处于启用状态。
   - 打开右侧辅助栏 `+` 菜单或左侧 Plugins 菜单中的 **Matt Panel**，确认面板正常加载且可切换工作区、复制提示词、打开 Markdown 文件与保存偏好。
   - 在 **MCP Servers** 设置中确认 `matt-panel_matt` 已连接且仅向模型暴露 13 个工具（8 个 `issue_*` + 4 个 `todo_*` + `open_panel`）。
2. **停用旧的全局独立 `matt` 条目（避免双进程重复工具）**：
   - 打开 `~/.gemini/config/mcp_config.json`，停用或移除 `mcpServers` 中旧的独立 `"matt"` 条目（指向仓库 `.github/extensions/matt-local-panel/mcp-server.mjs` 的配置）。
   - 在 Antigravity 中刷新 MCP Servers（或重启会话），确认不再存在重复的 `matt` 票据工具，所有票据操作统一由 `matt-panel_matt` 提供。
   - **切勿改动** VS Code / Copilot 侧既有配置；VS Code Copilot Canvas、独立浏览器与默认 12 工具独立 `mcp-server.mjs` 保持完全兼容。
