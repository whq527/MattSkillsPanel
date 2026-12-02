# 07: 独立Antigravity插件封装、一键构建同步与全量回归验收

Type: task
Status: done
Label: enhancement
Blocked by: 05, 06
Assignees: agent
Updated: 2026-12-02 23:45:07
## What to build

完成面向 Antigravity 的**独立自包含插件封装、最小配套规则、一键构建与本机同步脚本，以及全量双端回归与实机迁移验收**，交付可直接装入本机 Antigravity App（并兼容 Antigravity IDE / CLI 文本工具）使用的完整插件包，同时确保 VS Code Copilot Canvas 与独立浏览器模式完全不受影响。

- **标准 Antigravity 插件包元数据与资产**：
  - `plugin.json`：按官方校验规范声明插件名 `matt-panel`、展示名 `Matt Panel`、版本、描述、1:1 本地矢量图标（SVG）与建议提示词；
  - `mcp_config.json`：使用 server key `matt`（运行时命名空间 `matt-panel_matt`），通过 `${PLUGIN_ROOT}` 与 `${PLUGIN_DATA}` 启动纯 Node 服务并显式开启插件 UI 模式，同时支持可选环境变量覆盖持久化数据目录与开发期 HTML 热加载路径；
  - 最小配套规则 `rules/AGENTS.md`：向 Antigravity Agent 说明当前插件命名空间下的 4 个本地票据结构化读写工具与 `open_panel` 用法，以及写入前向用户确认工作区绝对路径 `root` 的纪律（不触碰 Copilot 侧提示词模板约定）；
  - 简洁的插件 `README.md`（含本机安装/同步说明、可选数据目录共享环境变量、以及迁移后停用旧独立 `matt` 全局 MCP 配置的指引）；
  - 严格**不打包全局工作流技能**（产物目录中不包含工作流 `skills/`），仅包含面板只读「技能目录」浏览所需的内置静态快照与默认提示词模板资产。
- **独立构建与一键同步脚本**：
  - 提供独立构建命令：从单一源码打包单文件 HTML、收集纯 Node 运行时模块与静态资产，输出干净、自包含的独立插件产物目录（不含 Copilot 专有入口/脚本、不含运行时 `node_modules`）；
  - 提供一键构建并同步命令：构建完成后将产物干净同步到本机 Antigravity 用户插件目录（默认 `~/.gemini/config/plugins/matt-panel/`，支持参数覆盖目标路径便于测试），同步过程仅更新插件产物目录，绝不改动仓库源码目录或已有 `${PLUGIN_DATA}` 持久化数据。
- **全量自动化验证与双端验收收口**：
  - 新增针对临时目标目录的构建与同步产物自动化测试，校验产物完整性、清单合法性、无 Copilot 专有文件、无运行时依赖、同步不破坏源码与既有数据，且能直接从产物目录独立拉起 MCP 服务跑通协议握手与工具调用；
  - 全量执行仓库既有全部 23 组单测与本特性全部新增测试，确认全绿；
  - 核对规格中列明的 Antigravity App（`aux_pane` / `global` / 会话工具联动）与 VS Code 回归手工验收项，并给出停用本机旧独立 `matt` MCP 配置的安全切换步骤。

## Acceptance criteria

- [x] 运行独立构建命令可生成自包含插件产物目录，内含合法的 `plugin.json`、`mcp_config.json`、`rules/AGENTS.md`、`README.md`、1:1 本地矢量图标、自包含单文件 HTML（< 10 MiB）与纯 Node 运行时文件及模板/技能静态资产
- [x] 插件产物目录严格不包含 `node_modules`、不包含全局工作流 `skills/` 目录、不包含 Copilot Canvas 专有文件，且能脱离仓库源码目录独立启动并跑通 MCP `initialize`、`tools/list`（5 个模型工具 + `app` 私有工具）与 `resources/read`
- [x] 运行一键构建并同步命令（以临时目录作为同步目标）可将完整插件产物干净写入目标目录、清理陈旧文件，同时不修改仓库源码目录、不覆盖或删除既有插件数据目录中的模板/最近工作区/界面偏好文件
- [x] 新增构建与一键同步产物自动化测试全部通过
- [x] 全库既有 23 组自动化测试与本特性所有新增测试（接缝一 + 接缝二）全绿通过，VS Code Copilot Canvas、独立浏览器与默认 4 工具独立 MCP 服务零回归
- [x] 提供清晰的本机一键同步、Antigravity 启用验证与停用旧独立 `matt` 全局配置的操作指引，且不触碰 VS Code / Copilot 既有 MCP 配置

## Implementation & Verification

- **插件静态资产与元数据**（`antigravity-plugin/`）：新增 `plugin.json`（`matt-panel` / `Matt Panel` / `1.0.0` / `assets/logo.svg` / 3 条建议提示词）、`mcp_config.json`（`matt` / `--plugin-ui` / `${PLUGIN_ROOT}` / `${PLUGIN_DATA}`）、1:1 矢量图标 `assets/logo.svg`、无 frontmatter 最小配套规则 `rules/AGENTS.md` 及含迁移指引的 `README.md`。
- **运行时解耦**：将 `.github/extensions/matt-local-panel/tools.mjs` 的 `scanWorkspace` 导入改指向 `./panel-service.mjs`（`server.mjs` 保留 re-export，HTTP/Copilot 零变化），并在 `mcp-apps.mjs` 默认 HTML 候选链补充 `../app.html`，确保产物内 `server/mcp-server.mjs` 脱离仓库与显式 `--app-html` 参数也可直接定位内置单文件 HTML。
- **构建与一键同步脚本**：新增 `scripts/build-antigravity-plugin.mjs`（`npm run build:plugin`）与 `scripts/sync-antigravity-plugin.mjs`（`npm run sync:plugin`），自动追踪 `mcp-server.mjs` 纯 Node 依赖闭包并拦截 Copilot/HTTP/外部包泄漏，只读技能快照置于 `server/skills/`（产物根目录无工作流 `skills/` 与 `SKILL.md`），内置源码子树与 `${PLUGIN_DATA}` 路径防误写守卫及 Windows 目录替换备份/重试机制。
- **自动化验证与实机发现**：
  - 新增 `.github/extensions/matt-local-panel/tests/antigravity-plugin-build.test.mjs`（4/4 通过）；
  - 全量测试 `npm.cmd run test:panel`（29 个测试文件）：**364 项中 363 通过、0 失败、1 跳过**（仅既有 Windows POSIX 权限位用例跳过），耗时 2.81s；
  - 已完成本机一键同步至 `~/.gemini/config/plugins/matt-panel/`（79 个文件，`app.html` 618.7 KiB），Antigravity 语言服务已实时发现 `matt-panel`（`matt-panel_matt`、`rules/AGENTS.md`、`hasSkills: false`），且未修改 `~/.gemini/config/mcp_config.json` 与任何 VS Code/Copilot 配置；
  - 已完成独立 `code-reviewer` 审查并修复所有审查项（子目录防呆守卫、Windows 替换备份重试、复用 `isWithin`/`entryUrl`）。
