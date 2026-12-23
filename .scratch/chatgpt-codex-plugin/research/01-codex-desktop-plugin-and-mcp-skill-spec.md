# 01: ChatGPT/Codex 桌面端本地插件规范、安装同步与 MCP 操作 Skill 机制调研

> 调研来源：全部结论均基于 OpenAI 官方文档（`developers.openai.com`）、`openai/codex` 开源仓库主干源码与 Issue（`github.com/openai/codex`）以及 Agent Plugins 官方规范与 JSON Schema（`agent-plugins.org`）。凡官方一手文档与源码未明确或涉及桌面客户端 UI 实机表现的细节，均在对应章节及文末显式标注为「需 Windows 客户端实机验证」。

---

## 一、插件目录结构与清单规范

Codex / ChatGPT 桌面端当前并行支持**两套插件打包格式**，官方推荐新插件采用 **Agent Plugins 1.0.0 可移植格式**，同时保留 **Codex 兼容格式**（`@plugin-creator` 当前默认脚手架仍生成兼容格式）([OpenAI Package your plugin](https://developers.openai.com/plugins/build/plugins))。

### 1.1 两种布局与覆盖优先级

#### A. Agent Plugins 可移植格式（官方推荐新包使用）

```text
my-plugin/
├── plugin.json                  # 必填：根清单，必须声明 Agent Plugins $schema
├── mcp.json                     # 可选：可移植 MCP Server 配置（固定路径，不可改名）
├── skills/                      # 可选：固定路径；仅扫描直接子目录 skills/<name>/SKILL.md
│   └── <skill-name>/
│       └── SKILL.md
├── hooks/                       # 可选：需在 extensions.com.openai.hooks 中显式引用
│   └── hooks.json
├── assets/                      # 可选：图标等资源（便携图标固定候选 assets/icon.{png,svg,webp}）
│   └── icon.png
└── .codex-plugin/
    └── plugin.json              # 可选：仅当根 plugin.json 不含 extensions.com.openai 时作回退 overlay
```

- **源码实证**（[`agent_plugin_manifest.rs`](https://github.com/openai/codex/blob/main/codex-rs/plugin-materialization/src/agent_plugin_manifest.rs)、[`loader.rs`](https://github.com/openai/codex/blob/main/codex-rs/core-plugins/src/loader.rs)）：
  - 若根 `plugin.json` 存在且声明了受支持的 `$schema`（当前 Codex 主干 `SUPPORTED_AGENT_PLUGIN_SCHEMA_URIS` 仅含 `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json`，尽管 [Agent Plugins 规范](https://agent-plugins.org/specification) 已发布 `1.1.0`），Codex 强制将其识别为 `PluginManifestFormat::AgentPlugin`：
    - 固定从 `./skills` 读取技能，且采用 `SkillDiscoveryMode::DirectChildren`（仅直接子目录 `<name>/SKILL.md`，不递归嵌套目录）。
    - 固定从 `./mcp.json` 读取 MCP 配置，并由 `parse_agent_plugin_mcp_config` 解析。
  - 若根 `plugin.json` 中存在 `extensions.com.openai` 对象，则**完全忽略 `.codex-plugin/plugin.json`（两者不合并）**；仅当 `extensions.com.openai` 缺失时，才读取 `.codex-plugin/plugin.json` 作为 OpenAI 展示字段、`apps` 与 `onboardingSkill` 的回退 overlay，但出于安全边界**不会继承 overlay 中的 `hooks`**（`resolved.paths.hooks = None`）([OpenAI Submission Guide](https://developers.openai.com/plugins/deploy/submission)、[`agent_plugin_manifest.rs`](https://github.com/openai/codex/blob/main/codex-rs/plugin-materialization/src/agent_plugin_manifest.rs))。

#### B. Codex 兼容格式（Legacy / `@plugin-creator` 脚手架）

```text
my-plugin/
├── .codex-plugin/
│   └── plugin.json              # 必填：仅放清单，其余文件放插件根目录
├── .mcp.json                    # 可选（或由 manifest 的 mcpServers 指定 "./.mcp.json"）
├── .app.json                    # 可选（注册的远程连接器 ID 映射）
├── skills/                      # 可选（默认 "./skills/"，递归扫描 SkillDiscoveryMode::Recursive）
├── hooks/
│   └── hooks.json               # 可选（未显式声明 hooks 时默认自动发现此文件）
└── assets/
```

- 兼容格式默认自动发现根 `.mcp.json`、`.app.json`、`skills/`（递归）与 `hooks/hooks.json`；若根 `plugin.json` 不带 Agent Plugins `$schema`（如普通前端项目自带无关 `plugin.json`），Codex 回退按兼容路径 `.codex-plugin/plugin.json`（或 `.claude-plugin/plugin.json`）识别 ([`loader.rs`](https://github.com/openai/codex/blob/main/codex-rs/core-plugins/src/loader.rs)、[`agent_plugin_manifest.rs`](https://github.com/openai/codex/blob/main/codex-rs/plugin-materialization/src/agent_plugin_manifest.rs))。

### 1.2 清单精确字段与 Schema 约束

#### `plugin.json`（Agent Plugins 1.0.0 根清单）

依据 [1.0.0 `plugin.schema.json`](https://agent-plugins.org/schemas/1.0.0/plugin.schema.json)（`additionalProperties: false`）：
- **必填字段**：
  - `$schema`：常量 `"https://agent-plugins.org/schemas/1.0.0/plugin.schema.json"`
  - `name`：1–64 字符，匹配 `^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$`（首尾字母或数字，中间仅允许小写 ASCII、数字、`.`、`-`，且不含 `--` 或 `..`；注意若后续提交公开目录则要求单连字符 kebab-case）。
- **可选字段**：`version`、`description`、`author`（`{name, email, url}`，`additionalProperties: false`）、`homepage`、`repository`、`license`、`keywords`（`string[]`）、`extensions`（按反向域名分组，OpenAI 占用 `extensions["com.openai"]`）。
- 禁止在根清单写入 `skills`、`mcpServers`、`hooks`、`agents`、`commands`（未识别顶层字段会被客户端警告并忽略）。

#### OpenAI 扩展字段（`extensions.com.openai` 或兼容格式 `.codex-plugin/plugin.json` 根）

依据 [OpenAI Submission & Manifest Reference](https://developers.openai.com/plugins/deploy/submission) 与 [`manifest.rs`](https://github.com/openai/codex/blob/main/codex-rs/plugin-materialization/src/manifest.rs)：
- 组件引用（所有路径必须以 `./` 开头且不逃逸插件根）：
  - `onboardingSkill`：`string`（如 `"./skills/setup/SKILL.md"`），指向包内技能。
  - `hooks`：`string | string[] | object | object[]`（在 Agent Plugins 格式中必须显式声明才会加载 hooks）。
  - `apps`：`string`（如 `"./.app.json"`，仅用于已注册的 ChatGPT App/MCP 连接器 ID，不可用于公开 ZIP 提交）。
  - 仅 Codex 兼容格式支持：`skills`（`string | string[]`，如 `"./skills/"`）、`mcpServers`（`string | object`，如 `"./.mcp.json"`）。
- `interface` 展示对象（Codex 兼容格式及公开提交时必填部分子字段）：
  - `displayName`（<=30 字符）、`shortDescription`（<=30 字符）、`longDescription`（<=4000 字符）、`developerName`（<=80 字符）、`category`（如 `"Developer Tools"` / `"Productivity"`）、`capabilities`（最多 20 项，每项 <=120 字符）。
  - 链接与提示：`websiteURL`、`supportURL`、`privacyPolicyURL`、`termsOfServiceURL`（MCP 审核时全部要求 HTTPS）、`defaultPrompt`（最多 3 条，源码 `manifest.rs` 允许单条 <=512 字符，公开提交要求 <=128 字符）。
  - 品牌与图标：`brandColor` / `brandColorDark`（`#RRGGBB`）、`composerIcon` / `composerIconDark`、`logo` / `logoDark`、`screenshots`（`string[]`）。

#### 图标规范

- **OpenAI / Codex 要求**（[Submission Icons](https://developers.openai.com/plugins/deploy/submission#icons-and-screenshots)）：支持 PNG、JPEG、WebP、SVG，单文件 `<= 5 MiB`；`composerIcon` 与 `logo` 必须为**正方形且 >= 48×48 px**，光栅图任意边 `<= 4096 px`；SVG 必须显式指定正方形数值宽高或 `>= 48×48` 的正方形 `viewBox`。路径相对插件根以 `./` 开头（推荐放 `./assets/`）。
- **Agent Plugins 可移植规范**（[Spec §4.3.1](https://agent-plugins.org/specification)）：默认自动发现 `assets/icon.<ext>`（全小写文件名），推荐提供 `512×512` 的 `assets/icon.png` 以保证跨客户端兼容；图标读取失败不会阻断插件加载。

#### `mcp.json`（Agent Plugins 1.0.0）vs `.mcp.json`（Codex 兼容格式）

- **Agent Plugins `mcp.json`**（[1.0.0 `mcp.schema.json`](https://agent-plugins.org/schemas/1.0.0/mcp.schema.json)、[`agent_plugin_config.rs`](https://github.com/openai/codex/blob/main/codex-rs/codex-mcp/src/agent_plugin_config.rs)）：
  - 顶层必填 `$schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json"` 与 `mcpServers`（`additionalProperties: false`）。
  - 每个 server 必须显式声明 `type`：`"stdio"`、`"streamable-http"` 或 `"sse"`（注意：Codex 源码明确拒绝 `"sse"`：`Agent Plugins legacy SSE transport is not supported by Codex`）。
  - `stdio` 允许字段：`type: "stdio"`、`command`（必填）、`args`、`env`、`cwd`。
- **Codex 兼容 `.mcp.json`**（[`plugin_config.rs`](https://github.com/openai/codex/blob/main/codex-rs/codex-mcp/src/plugin_config.rs)、[Codex MCP Docs](https://developers.openai.com/codex/mcp)）：
  - 无 `$schema`，支持 `{"mcpServers": {...}}` 或顶层直接为 server map；HTTP server 的 `oauth` 子字段使用 camelCase（`clientId`、`clientSecret`、`callbackUrl`、`callbackPort`）；`type` 可省略或写 `"stdio"` / `"http"` / `"streamable-http"`。

### 1.3 官方 Schema 与校验工具

- **官方 JSON Schema**：
  - `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json`
  - `https://agent-plugins.org/schemas/1.0.0/mcp.schema.json`
  - （注：Schema 1.1.0 已发布，但 Codex 主干当前仅接受 1.0.0 URI。）
- **官方校验命令现状**：Codex CLI（[`developer-commands`](https://developers.openai.com/codex/developer-commands)）仅提供 `codex plugin {add,list,remove,marketplace}`，**没有内置独立的 `codex plugin validate` 校验子命令**。本地仅在加载/安装时由 Rust 解析器校验并在日志输出诊断；官方的全面自动化校验仅在 Platform 开发者后台上传公开 ZIP 时触发（报错码参考 [Plugin submission errors](https://developers.openai.com/plugins/deploy/submission-errors)）。（注：第三方社区工具如 `plugin-scanner` 存在，非 OpenAI 官方提供。）

---

## 二、Windows 本地安装、发现与热更新机制

### 2.1 Marketplace 发现路径与 Windows 主目录解析

Codex（含 ChatGPT 桌面端本地 Codex 运行时与 Codex CLI）通过 Marketplace 目录发现本地插件 ([Package your plugin](https://developers.openai.com/plugins/build/plugins#how-local-marketplaces-work)、[`marketplace.rs`](https://github.com/openai/codex/blob/main/codex-rs/core-plugins/src/marketplace.rs))：

1. **支持识别的 Marketplace 清单相对路径**（按 [`marketplace.rs`](https://github.com/openai/codex/blob/main/codex-rs/core-plugins/src/marketplace.rs) `MARKETPLACE_MANIFEST_RELATIVE_PATHS` 顺序）：
   - `.agents/plugins/marketplace.json`（推荐标准路径）
   - `.agents/plugins/api_marketplace.json`
   - `.claude-plugin/marketplace.json`（兼容回退）
   - `.cursor-plugin/marketplace.json`（兼容回退）
2. **默认自动扫描位置**：
   - **个人级 Marketplace**：`~/.agents/plugins/marketplace.json`（官方示例建议将插件目录放在 `~/.codex/plugins/<plugin-name>`，但并非强制，`source.path` 可指向同一根目录下的任意相对子目录）。
   - **仓库级 Marketplace**：`$REPO_ROOT/.agents/plugins/marketplace.json`（官方示例通常放在 `$REPO_ROOT/plugins/<plugin-name>`）。
   - **Windows 主目录（`~`）解析规则**（[`marketplace.rs`](https://github.com/openai/codex/blob/main/codex-rs/core-plugins/src/marketplace.rs) `home_dir()`）：依次检查环境变量 `HOME`（非空且为绝对路径）→ `USERPROFILE`（非空且为绝对路径）→ `dirs::home_dir()`；`CODEX_HOME` 默认为 `%USERPROFILE%\.codex`（或显式设置的 `CODEX_HOME`）。
3. **`marketplace.json` 路径解析约束** ([Package your plugin](https://developers.openai.com/plugins/build/plugins#marketplace-metadata))：
   - `source` 支持 `{"source": "local", "path": "./plugins/my-plugin"}`（或简写字符串 `"./plugins/my-plugin"`），也支持 `url`、`git-subdir`、`npm`。
   - **`source.path` 相对 Marketplace 根目录解析（即 `.agents/` 的父目录），而非 `.agents/plugins/` 目录**；必须以 `./` 开头且不可逃逸根目录。
   - 推荐同时填写 `policy: {"installation": "AVAILABLE", "authentication": "ON_INSTALL"}`、`category` 与 `interface.displayName`。

### 2.2 桌面端「插件 → 添加」与 CLI 注册入口

- **CLI 显式添加本地 Marketplace**（[Package your plugin](https://developers.openai.com/plugins/build/plugins#add-a-marketplace-from-the-cli)、[`marketplace_add.rs`](https://github.com/openai/codex/blob/main/codex-rs/core-plugins/src/marketplace_add.rs)）：
  - 执行 `codex plugin marketplace add <local-marketplace-root>`（目录内需含 `.agents/plugins/marketplace.json`），会在 `$CODEX_HOME/config.toml` 自动写入：
    ```toml
    [marketplaces.<marketplace_name>]
    source_type = "local"
    source = "E:\\path\\to\\marketplace-root" # canonicalize 后的绝对路径
    ```
  - 与 Git 源不同，添加本地目录**不会把 marketplace 本身复制进 `~/.codex/marketplaces/`**，而是直接记录本地根目录路径；随后再通过 `codex plugin add <plugin>@<marketplace>` 或桌面端 UI 安装具体插件。
- **桌面端交互入口**：
  - 官方文档明确说明：在 ChatGPT 桌面端的 **Plugins** 目录（以及 Personal / Marketplace 选择器）中，个人 `~/.agents/plugins/marketplace.json` 与当前项目 `.agents/plugins/marketplace.json` 会作为可选来源出现，重启桌面端后即可浏览并点击安装 ([Package your plugin](https://developers.openai.com/plugins/build/plugins#build-your-own-curated-plugin-list))。
  - **待实机验证空白**：官方英文文档未详细描述 Windows ChatGPT/Codex 桌面端「插件 → 添加（+ Add More...）」弹窗本身是否支持直接浏览/选择本地文件夹（或自动调用 `marketplace/add`），还是仅在配置了 `marketplace.json` / CLI `codex plugin marketplace add` 后在来源列表出现，**需 Windows 客户端实机验证**。

### 2.3 安装缓存与热刷新机制（关键注意事项）

- **安装即复制到缓存目录**（[How local marketplaces work](https://developers.openai.com/plugins/build/plugins#how-local-marketplaces-work)、[`store.rs`](https://github.com/openai/codex/blob/main/codex-rs/plugin-materialization/src/store.rs)）：
  - 点击安装或 `codex plugin add` 时，Codex **不会直接原地挂载源目录**，而是将插件整包复制（跳过符号链接）到：
    ```text
    $CODEX_HOME/plugins/cache/<marketplace_name>/<plugin_name>/<version>/
    ```
    Windows 下通常为 `C:\Users\<User>\.codex\plugins\cache\<marketplace_name>\<plugin_name>\<version>\`。
  - 若清单未写 `version`：Codex 兼容格式使用 `local`，Agent Plugins 格式使用 `1.0.0`。
- **修改本地插件后的热刷新行为**：
  1. **不会实时热更新运行中会话**：官方明确指出修改本地插件后需要更新源目录并**重启 ChatGPT 桌面端**，且变更在新对话/新 CLI 会话生效 ([Install a local plugin manually](https://developers.openai.com/plugins/build/plugins#install-a-local-plugin-manually)、[Plugins overview](https://developers.openai.com/codex/plugins))。
  2. **源码级缓存陷阱（版本号未变不覆盖）**（[`loader.rs`](https://github.com/openai/codex/blob/main/codex-rs/core-plugins/src/loader.rs) `refresh_non_curated_plugin_cache_with_mode`、[`manager.rs`](https://github.com/openai/codex/blob/main/codex-rs/core-plugins/src/manager.rs)）：
     - 自动后台刷新使用的是 `NonCuratedCacheRefreshMode::IfVersionChanged`：若源目录的 `plugin_version` 与缓存中 `active_plugin_version` 一致（且 marketplace 路径与 source 未变），Codex **直接返回 `Ok(false)`，跳过重新复制**！
     - 仅当递增了 `plugin.json` 的 `version`、更换了 source/marketplace 路径，或执行卸载重装（`codex plugin remove` + `codex plugin add`），缓存才会被更新（`codex plugin marketplace upgrade` 源码仅刷新 `source_type = "git"` 的 marketplace，即使其内部后续会调用 `ForceReinstall` 刷新受影响的已配置插件）。
     - **实机验证建议**：本地开发调试阶段，确认修改源码后仅重启桌面端是否会触发 `ForceReinstall`，或必须配合递增 `version` / 重装（或直接通过符号链接/开发态配置调试）。

### 2.4 与全局 `~/.codex/config.toml` 的并存与冲突规则

- **插件启用配置**（[`config-reference`](https://developers.openai.com/codex/config-file/config-reference)）：
  - 在 `$CODEX_HOME/config.toml`（用户级）或受信任项目的 `.codex/config.toml`（项目级，优先级高于用户级）中通过 `[plugins."<plugin>@<marketplace>"]` 控制 `enabled = true|false`，并可通过 `[plugins."<plugin>@<marketplace>".mcp_servers.<server>]` 覆盖插件内置 MCP 的 `enabled`、`enabled_tools`、`disabled_tools`、`default_tools_approval_mode` 与单工具 `approval_mode`。
- **与 `[mcp_servers.<name>]` 的同名冲突优先级**（[`codex-mcp/src/catalog.rs`](https://github.com/openai/codex/blob/main/codex-rs/codex-mcp/src/catalog.rs)）：
  - Codex 对所有来源的 MCP Server 统一汇总并按 `RegistrationPrecedence` 排序覆盖：
    ```text
    Plugin (0) < SelectedPlugin (1) < Config (2) < Compatibility (3) < Extension (4)
    ```
  - **结论**：
    1. 若全局 `~/.codex/config.toml` 或项目 `.codex/config.toml` 中存在与插件内同名的 `[mcp_servers.<name>]`（`Config` 级），**`config.toml` 直接胜出并覆盖（shadow）插件内声明的同名 MCP Server**，不会同时启动两个同名进程。
    2. 若两个已启用插件声明了同名的 MCP Server，`Plugin(Reverse(plugin_order))` 决定靠前的插件胜出（后者被覆盖）。
    3. 不会将插件 `.mcp.json`/`mcp.json` 内容写回用户的 `[mcp_servers]`；两者在内存 catalog 中合并解析。

---

## 三、本地 `stdio` MCP Server 运行契约

### 3.1 路径占位符、相对路径基准与默认 `cwd`（格式间存在重大差异）

源码证实 **Agent Plugins `mcp.json`** 与 **Codex 兼容 `.mcp.json`** 在路径解析上行为**完全不同**：

| 维度 | Agent Plugins 1.0.0 根 `mcp.json` (`agent_plugin_config.rs`) | Codex 兼容 `.mcp.json` (`plugin_config.rs`) |
| --- | --- | --- |
| **占位符支持（`args` / `env`）** | **支持**字面量替换 `${PLUGIN_ROOT}` 与 `${PLUGIN_DATA}` | **不支持**替换 `${PLUGIN_ROOT}` / `${CLAUDE_PLUGIN_ROOT}`，会作为字面字符串传入（见 [`openai/codex#35762`](https://github.com/openai/codex/issues/35762)） |
| **自动注入环境变量** | 自动向子进程注入 `PLUGIN_ROOT`（插件缓存根绝对路径）与 `PLUGIN_DATA`（`$CODEX_HOME/plugins/data/agent-plugins/<sha256前32位>`，且自动建目录）；禁止在 `env` 中覆盖这两个保留键 | 不注入 `PLUGIN_ROOT` / `PLUGIN_DATA`（注：仅插件 **Hooks** 会注入 `PLUGIN_ROOT` / `PLUGIN_DATA` / `CLAUDE_PLUGIN_ROOT` / `CLAUDE_PLUGIN_DATA`） |
| **`command` 约束与解析** | 仅允许**裸命令名**（如 `"node"`，不得含 `/`、`\` 或 Windows 盘符）或 **`./` 相对路径**（解析为缓存根内绝对路径） | 透传 `command`；不会按插件根解析 `./` 相对路径 |
| **默认 `cwd`（未填时）** | **默认设为 `${PLUGIN_ROOT}`（插件缓存根目录）** | **不设置 `cwd`**，继承 Codex 会话宿主进程的默认工作目录（桌面端可能为用户目录或 `/` 等，见 [`openai/codex#22842`](https://github.com/openai/codex/issues/22842)） |
| **显式 `cwd` 规则** | 必须为 `./...`、`${PLUGIN_ROOT}[/...]` 或 `${PLUGIN_DATA}[/...]`，不可含反斜杠 `\` 且校验不逃逸边界 | 仅当 `cwd` 为非绝对路径（如 `"./"` 或 `"."`）时，用 `plugin_root.join(cwd)` 解析为插件缓存根内路径 |

- **核心工程结论**：
  - 若使用 **Agent Plugins 1.0.0 `mcp.json`**：可直接写：
    ```json
    {
      "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
      "mcpServers": {
        "matt": {
          "type": "stdio",
          "command": "node",
          "args": ["${PLUGIN_ROOT}/dist/mcp-server.mjs"],
          "cwd": "${PLUGIN_ROOT}"
        }
      }
    }
    ```
  - 若因兼容旧版/桌面端习惯使用 **`.codex-plugin/plugin.json` + `.mcp.json`**：切勿在 `.mcp.json` 的 `command`/`args` 中写 `${PLUGIN_ROOT}`，应显式设置 `"cwd": "./"` 并让 `args` 使用相对于插件根的路径（如 `["./dist/mcp-server.mjs"]`），依赖 Node 在 `"cwd"` 下解析脚本路径 ([`openai/codex#22842`](https://github.com/openai/codex/issues/22842)、[Discussion #28145](https://github.com/openai/codex/discussions/28145))。

### 3.2 Windows 路径、空格与分隔符处理

1. **正斜杠强制要求**：在 Agent Plugins `mcp.json` 中，`is_portable_path_suffix` **显式禁止路径出现反斜杠 `\`**（包括 `command` 的 `./` 路径与 `cwd`），统一使用 `/`；Codex 解析后会转换为宿主平台原生路径（并在 Windows 上通过 `host_path_string` 剥离 `std::fs::canonicalize` 产生的 `\\?\` UNC 前缀）。
2. **用户名/目录空格安全**：`command` 与 `args` 按结构化参数数组传递（不经过 shell 拼接，见 [Agent Plugins Design Decisions](https://agent-plugins.org/specification)），因此即便 `%USERPROFILE%` 含空格（导致缓存路径如 `C:\Users\Alice Smith\.codex\plugins\cache\...`），将 `"${PLUGIN_ROOT}/..."` 作为 `args` 的独立元素传给 `node` 不会因空格断裂。
3. **环境变量大小写去重（Windows）**：`agent_plugin_config.rs` 在 `#[cfg(windows)]` 下会校验 `env` 中不能存在仅大小写不同的键，也不能覆盖 `plugin_root` / `plugin_data`（大小写不敏感）。
4. **Windows Sandbox 下对插件缓存/目标仓库的访问权限**：虽然 Windows 原生沙箱文档（[`windows-sandbox`](https://developers.openai.com/codex/windows/windows-sandbox)）说明桌面端可在 PowerShell 下原生沙箱运行，但本地插件 `stdio` MCP 子进程读取 `~/.codex/plugins/cache/...` 自身文件以及读写用户指定任意项目 `.scratch/` 目录时，是否会受 Windows Sandbox 约束或触发额外审批，官方未明文列出细则，**需 Windows 客户端实机验证**。

### 3.3 Codex 会话中插件内 MCP 工具命名空间

依据 [`rmcp_client.rs`](https://github.com/openai/codex/blob/main/codex-rs/codex-mcp/src/rmcp_client.rs)、[`tools.rs`](https://github.com/openai/codex/blob/main/codex-rs/codex-mcp/src/tools.rs) 与 [`mcp/mod.rs`](https://github.com/openai/codex/blob/main/codex-rs/codex-mcp/src/mcp/mod.rs)：

- **不带插件名前缀**：`regular_mcp_tool_info_from_listed_tool` 直接以 `mcpServers` 中的 `<server_key>` 作为 `callable_namespace`（而非 `<plugin>__<server>`）。
- **标准命名空间格式**：默认情况下（`prefix_mcp_tool_names = true`），`normalize_tools_for_model_with_prefix` 为每个非 `non_prefixed_mcp_tool_servers` 的服务器加上 `mcp__` 前缀：
  - Responses API Namespace 名称：`mcp__<sanitized_server_key>`
  - 工具名称：`<sanitized_tool_name>`
  - 在扁平化模型端点、Hook 事件（`PreToolUse` / `PostToolUse` 的 `tool_name`）及非命名空间回退中表现为：`mcp__<sanitized_server_key>__<sanitized_tool_name>`。
  - 例如若插件 `mcp.json` 中 server key 为 `"matt"`，工具名为 `"issue_get"`，则模型可见工具标识为 `mcp__matt__issue_get`（或命名空间 `mcp__matt` 下的 `issue_get`）。
- **字符清洗与连字符风险**：`sanitize_responses_api_tool_name` 仅保留 ASCII 字母、数字与 `_`，其余字符替换为 `_`；总长超过 128 字节或发生重名碰撞时，自动附加 `_<12位SHA1>`。此外，[`openai/codex#33063`](https://github.com/openai/codex/issues/33063) 报告过包含连字符 `-` 的 plugin MCP server key（如 `context-library`）在部分版本（0.144.3）出现可列出但模型不可调用的 Bug，而改用下划线/纯字母数字（如 `matt` 或 `matt_panel`）可完全规避。

---

## 四、配套「MCP 操作 Skill / 规则」承载机制

### 4.1 插件可承载的指令/纪律机制矩阵

| 机制 | 插件内是否支持 | 加载/生效语义 | 适用性评估 |
| --- | --- | --- | --- |
| **`skills/<name>/SKILL.md`** | **支持**（核心标准） | Agent Plugins 扫描 `skills/` 直接子目录；兼容格式递归扫描。随插件启用自动对会话可见，受渐进式披露与预算约束 ([Build skills](https://developers.openai.com/codex/build-skills)) | **推荐主力承载** MCP 工具工作流与操作纪律 |
| **`onboardingSkill`** | **支持**（OpenAI 扩展） | 在 `extensions.com.openai.onboardingSkill` 指向包内 `SKILL.md`；用户安装后执行 setup 时自动在新对话或当前对话唤起 ([Package your plugin](https://developers.openai.com/plugins/build/plugins#add-an-onboarding-skill)) | 适合首次安装后的引导/工作区说明 |
| **插件 Hooks（`hooks` / `hooks/hooks.json`）** | **仅本地手动安装桌面端/CLI 支持**（不可提交公开目录，不支持云端 Work） | 需用户显式 review & trust 当前 hook hash 后才运行；可通过 `SessionStart` / `UserPromptSubmit` / `PreToolUse` 注入 `additionalContext` 或拦截工具调用。注意：Agent Plugins 格式必须在 `extensions.com.openai.hooks` 显式声明，不会自动发现 `hooks/hooks.json` ([Hooks](https://developers.openai.com/codex/hooks)、[`loader.rs`](https://github.com/openai/codex/blob/main/codex-rs/core-plugins/src/loader.rs)) | 可作强约束护栏，但增加用户信任弹窗摩擦且无法跨 Web/公开目录 |
| **MCP `instructions` 字段** | **支持**（MCP 协议自带） | Codex 在 MCP 初始化握手时读取服务器返回的 `instructions`，作为服务器级通用纪律随工具暴露给模型；官方建议前 512 字符自包含 ([Codex MCP Docs](https://developers.openai.com/codex/mcp#supported-mcp-features)) | **极佳轻量补充**，无需额外 Skill 文件即可约束工具调用规范 |
| **`AGENTS.md`** | **不支持插件内置** | 仅从 `$CODEX_HOME/AGENTS.md`（用户全局）与当前仓库层级目录加载 ([Customization](https://developers.openai.com/codex/customization/overview)) | 不可通过插件分发 |
| **Codex `rules/`（`.rules`）** | **不支持插件内置** | 仅从 `~/.codex/rules/` 与受信任 `<repo>/.codex/rules/` 加载 Starlark `prefix_rule()`，用于沙箱外 shell 命令审批控制，并非提示词规则 ([Codex Rules](https://developers.openai.com/codex/rules)) | 非模型指令机制，不可通过插件分发 |

### 4.2 插件 Skill 触发方式与 `0.176.0+` 重要变化

1. **手动显式触发**：
   - 在 ChatGPT 桌面端/网页输入 `@` 选择插件或内置技能；在 Codex CLI/IDE 中使用 `/skills` 或 `$` 触发（插件技能形式为 `$<plugin>:<skill>`，如 `$matt-panel:issue-triage`）。
   - 当用户显式 `@mention` 插件时，`core/src/plugins/injection.rs` 与 `render.rs` 会向模型注入一段结构化提示，明确告知该插件对应的 `skill_namespace` 与可用的 `mcp_servers` 列表。
2. **自动隐式触发与 `0.176.0+` 关键变更**：
   - 默认允许模型按任务自动选择技能；若想禁止自动触发仅允许显式 `$` / `@` 调用，可在技能内 `agents/openai.yaml` 中配置 `policy.allow_implicit_invocation: false` ([Codex Skills](https://developers.openai.com/codex/skills#optional-metadata))。
   - **重要变化（Codex CLI `0.176.0+` 起）**：官方变更了默认技能目录注入策略——**默认从模型初始技能列表中省略 `description`，仅展示技能名（含 `plugin:name`）与路径/定位器**（除非用户在 `~/.codex/config.toml` 开启 `[features] omit_skill_descriptions = false`）([Codex Skills](https://developers.openai.com/codex/skills#skill-descriptions-in-codex-cli))。
   - **对插件设计的直接影响**：仅靠 `SKILL.md` 的 `description` 已不足以保证在所有新版本 Codex 中被隐式精准命中；**技能文件夹/name 本身必须直观自描述**，并结合 **MCP Server 的 `instructions` 字段** 以及 **MCP 工具 `description` / schema 描述**共同构成多层防线。
   - 另注意默认所有可用技能列表共享上下文预算（模型上下文窗口的 2%，未知窗口上限 8,000 字符，可通过 `skills.max_context_tokens` 最高调至 10,000 tokens）([Codex Skills](https://developers.openai.com/codex/skills#context-budget-for-the-initial-skill-list))。

### 4.3 与用户全局 `~/.agents/skills` / `~/.codex/skills` 并存与隔离语义

1. **宿主发现根清单**（[`host_roots.rs`](https://github.com/openai/codex/blob/main/codex-rs/ext/skills/src/host_roots.rs)、[Codex Skills](https://developers.openai.com/codex/skills#where-codex-loads-local-skills)）：
   - 仓库级：从 CWD 向上至 `$REPO_ROOT` 的 `.agents/skills`（`SkillScope::Repo`），以及受信任项目的 `.codex/skills`。
   - 用户级：`$HOME/.agents/skills`（`SkillScope::User`，推荐标准），以及 `~/.codex/skills`（源码注释明确标为 `// Deprecated user skills location ($CODEX_HOME/skills), kept for backward compatibility`）。
   - 系统/管理级：`/etc/codex/skills`（`Admin`）及 `$CODEX_HOME/skills/.system`（`System`）。
   - 插件级：通过 `plugin_skill_roots` 单独注入，来源附带 `PluginIdentity` 与 `plugin_namespace`（即清单 `name`）。
2. **命名空间隔离与不合并语义**：
   - 插件技能在模型可见目录与读取路由中使用 **`<plugin_name>:<skill_name>`** 命名空间（见 [`catalog_prompt.rs`](https://github.com/openai/codex/blob/main/codex-rs/ext/skills/src/catalog_prompt.rs) 与 [`render_dedup.rs`](https://github.com/openai/codex/blob/main/codex-rs/ext/skills/src/render_dedup.rs)），因此与用户 `~/.agents/skills/<skill_name>` 或 `~/.codex/skills/<skill_name>` **不会发生名称覆盖或合并**——官方文档明确说明同名技能不会合并，各自在选择器中独立出现 ([Codex Skills](https://developers.openai.com/codex/skills#where-codex-loads-local-skills))。
   - 用户可通过 `~/.codex/config.toml` 的 `[[skills.config]]` 按绝对 `path` 或 `name` 单独禁用任意技能，也可以通过 `[plugins."<plugin>@<marketplace>"] enabled = false` 整体关闭插件及其捆绑技能与 MCP。

---

## 五、官方文档未明确、需 Windows 客户端实机验证项

以下 4 项细节在 OpenAI 官方文档与开源 Rust 核心源码中未完全覆盖桌面端闭源 Electron/UI 层实现，建议在进入实现或验收前于 Windows ChatGPT/Codex 桌面端实机确认：

1. **桌面端「插件 → 添加」UI 对本地目录的直接支持度**：确认 Windows ChatGPT 桌面端「Plugins」页面的添加/导入按钮是否允许直接选择本地插件目录或 `marketplace.json`，还是必须先在 `~/.agents/plugins/marketplace.json`（或通过 `codex plugin marketplace add <path>`）注册后才在来源列表可见。
2. **本地插件编辑后重启桌面端的缓存刷新判定**：实测在 Windows 桌面端修改源目录代码（保持 `plugin.json` 的 `version` 不变）后仅重启桌面端，`~/.codex/plugins/cache/...` 是否会自动更新，还是受 `IfVersionChanged` 限制必须递增 `version` / 重装才生效。
3. **Windows Sandbox 下插件缓存与跨工作区 `.scratch/` 读写权限**：实测在桌面端开启默认 Windows Sandbox 时，插件内 `stdio` Node MCP 进程从 `%USERPROFILE%\.codex\plugins\cache\...` 启动后，读写任意指定 `root` 工作区 `.scratch/` 目录是否会被沙箱拦截或需要额外目录授权。
4. **桌面端 UI 对 Agent Plugins 1.0.0（根 `plugin.json` + `mcp.json`）与内置 `stdio` MCP 状态的展示差异**：实测桌面端 Plugins 面板在加载根 `plugin.json` + `mcp.json`（`type: "stdio"`）时，是否能正确展示图标（`extensions.com.openai.interface` vs `assets/icon.png`）与本地 stdio MCP 开关/工具列表。
