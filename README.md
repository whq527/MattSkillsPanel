# MattSkillsPanel

本地 Markdown 票据与任务面板（Matt Panel）。项目提供一个本地面板，以及 MCP 服务 `matt`，用来读写 `.scratch/` 下的规格、探索地图和任务票，并可打包成 Antigravity 或 Codex 插件使用。

> **说明**：本仓库仅供个人自用，不提供支持，也不保证兼容性或稳定性。

## 功能

- 本地面板：浏览项目的规格、任务票和项目文档，支持搜索和过滤。
- MCP 工具：`issue_create`、`issue_get`、`issue_list`、`issue_patch`、`open_panel`。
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

个人源只有在分发内容改变时才升版。安装或升级后，打开 Codex。如果 Codex 正在运行，请完全退出再重开。同步输出分别报告个人源、安装状态与待核实的桌面加载状态。用已安装的 `issue_list` 在确认的工作区查询 `data.pluginVersion`，并核对 MCP 初始化版本与操作指引、`$matt-panel:issue-operations`，以及安装缓存中的清单和 Skill。CLI 可直接使用四个票据工具。卸载遇到文件占用时，先退出相关 Codex 会话并等 Matt MCP 服务退出，再用宿主的卸载入口重试。

## 出处

本项目参考并改造自 [FeatherHunter/dsh-mattpocock-skills-deck](https://github.com/FeatherHunter/dsh-mattpocock-skills-deck)，感谢原作者。该项目又围绕 Matt Pocock 的 skills 展开。本仓库中的实现与原项目已有较大差异，原项目的版权与许可请以其仓库为准。
