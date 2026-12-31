# MattSkillsPanel

本地 Markdown 票据与任务面板（Matt Panel）。项目提供一个本地面板，以及 MCP 服务 `matt`，用来读写 `.scratch/` 下的规格、探索地图和任务票，并可打包成 Antigravity 或 Codex 插件使用。

> **说明**：本仓库仅供个人自用，不提供支持，也不保证兼容性或稳定性。

## 功能

- 本地面板：浏览项目的规格、任务票和项目文档，支持搜索和过滤。
- MCP 工具：8 个票据工具（`issue_context`、`issue_create`、`issue_create_many`、`issue_get`、`issue_get_many`、`issue_list`、`issue_patch`、`issue_patch_many`）、4 个待办工具（`todo_list`、`todo_get`、`todo_create`、`todo_patch`）；启用面板 UI 时另有 `open_panel`。
- 票据保存在工作区的 `.scratch/<feature>/` 下，用 Markdown 保存，通过内容指纹 `digest` 做乐观并发校验。
- 可打包为 Antigravity 或 Codex 插件，并同步到本机的插件目录。

## 目录

| 路径 | 说明 |
| --- | --- |
| `.github/extensions/matt-local-panel/` | 面板、HTTP 服务、MCP 服务及测试 |
| `antigravity-plugin/` | Antigravity 插件的清单、规则与 MCP 配置 |
| `codex-plugin/` | Codex 插件的清单、MCP 配置与票据操作 Skill |
| `scripts/` | 构建 MCP App、打包并同步插件的脚本 |
| `docs/` | 项目文档与议题跟踪约定 |
| `.scratch/` | 本项目自己的规格与任务票 |
| `GLOSSARY.md` | 领域术语表 |

## 使用

需要 Node.js。

```bash
npm install
npm run test:panel      # 运行面板测试
npm run build:app       # 构建 MCP App
npm run build:plugin    # 打包 Antigravity 插件
npm run sync:plugin     # 同步插件到本机（Windows 下也可运行 sync-antigravity-plugin.bat）
```

### Windows Codex 插件

运行 `sync-codex-plugin.bat` 构建、校验并同步到 `%USERPROFILE%` 下的个人市场。脚本使用 Codex 桌面端附带的 CLI 或 PATH 中的 Codex CLI 自动安装 **Matt Panel**，并核对启用状态和安装缓存。已有生效的全局 `mcp_servers.matt` 时，先在 Codex 配置中停用它，再重试。也可分别运行 `npm run build:codex-plugin`、`npm run verify:codex-plugin` 和 `npm run sync:codex-plugin`。

个人源只有在分发内容改变时才升版。安装或升级后，打开 Codex。如果 Codex 正在运行，请完全退出再重开。同步输出分别报告个人源、安装状态与待核实的桌面加载状态。用已安装的 `issue_list` 在确认的工作区查询 `data.pluginVersion`，并核对 MCP 初始化版本与操作指引、`$matt-panel:issue-operations`，以及安装缓存中的清单和 Skill。CLI 可直接使用 8 个票据工具和 4 个待办工具。卸载遇到文件占用时，先退出相关 Codex 会话并等 Matt MCP 服务退出，再用宿主的卸载入口重试。

## 核对只读盘点能力

以下步骤用于核查实际加载的版本。打包测试只覆盖服务协议，桌面端仍需分别核实。

1. 在 VS Code / Copilot 的 `matt`、Antigravity 的 `matt-panel_matt` 和 Codex 的 `mcp__matt` 下分别查看工具清单（MCP `tools/list`）。核对 `issue_list` 的 `compact`、`pageSize`、`cursor`，以及 `issue_get_many` 的 `items` 和 `maxChars`。按实际命名空间调用。
2. 只允许 `issue_list`、`issue_get` 和 `issue_get_many`。每次传入已确认的绝对 `root`。先用 `{"root":"D:/work/project","compact":true,"pageSize":10}` 列出一页。用返回的 `nextCursor` 作为下次 `cursor`，直到它为 null。即使已到末页，也要检查 `scanComplete` 和 `errors`。
3. 从清单提取 `feature`、`kind` 和票据的 `number`，例如 `{"root":"D:/work/project","items":[{"feature":"demo","kind":"ticket","number":1}]}`。按 `index` 对应请求，按 `nextIndex` 继续未处理的项。每批最多 25 项，默认 JSON 回执预算 64000 个 UTF-16 代码单元。单项有 `nextCursor` 时，将它放入同一项的 `cursor` 续读。逐项核对原文和单读结果，指纹变化时丢弃旧片段。复列后只补读新增、修改和缺失项，单列删除和未核实项。
4. 连接旧服务时分别检查列表参数和批读工具。缺批读就逐项 `issue_get`。缺精简列表就用原参数，按返回路径提取身份，并说明无法证明扫描完整性或可靠比对期间变化。记录各宿主实际发现的工具、调用结果和降级情况。盘点无需创建、更新票据或落盘保存分析结果。

## 出处

本项目参考并改造自 [FeatherHunter/dsh-mattpocock-skills-deck](https://github.com/FeatherHunter/dsh-mattpocock-skills-deck)，感谢原作者。该项目又围绕 Matt Pocock 的 skills 展开。本仓库中的实现与原项目已有较大差异，原项目的版权与许可请以其仓库为准。
