# 面板数据目录与界面偏好的磁盘真源

Status: closed
Updated: 2026-12-13 12:46:39
## 问题背景

面板有三处可写状态：提示词模板覆盖、最近工作区历史、界面偏好（主题与三档字号）。前两者已经在磁盘上，界面偏好却仍分裂成两套机制：

1. **HTTP 侧（VS Code Copilot Canvas 与 `launch-server.cmd` 浏览器）的主题与字号仍然存在浏览器 `localStorage`。** 这两条入口都默认 `port: 0`（随机端口），而 `localStorage` 按 `origin`（含端口）隔离，因此每次重开面板都会回到默认主题与默认字号。同样的问题在「最近目录」上已经被 #42 踩过一次并改成磁盘真源，界面偏好是遗留的同类缺陷。
2. **磁盘真源在 HTTP 侧完全没接。** `ui-preferences.mjs` 与 `panel-service.mjs` 的 `getUiPreferences` / `saveUiPreferences` 早已存在，Antigravity 的 MCP App 端通过 `panel_get_ui_preferences` / `panel_save_ui_preferences` 正常使用；HTTP 侧却没有 `/api/preferences` 路由，`http-host-adapter.mjs` 的 `preferences` 仍自行读写 `localStorage`。
3. **默认数据目录落在扩展安装目录本身，容易污染仓库。** `resolvePanelDataDirectory` 的回退是扩展目录；`prompt-templates.json`、`ui-preferences.json`、`recent-workspaces.json` 会直接写进 `.github/extensions/matt-local-panel/`。`.gitignore` 目前只忽略了 `recent-workspaces.json` 及其临时文件，另外两份没有覆盖。

## 目标与核心设计

### 1. 统一回退到独立子目录 `.data`

`resolvePanelDataDirectory` 的 `fallbackDirectory` 默认值由「扩展目录」改为「扩展目录下的 `.data`」。解析优先级保持现存的 `MATT_PANEL_DATA_DIR` > 显式 `dataDirectory`（`--data-dir` / `${PLUGIN_DATA}`）> 回退。改一处即可同时覆盖 Copilot Canvas、`launch-server.cmd` 浏览器与省略 `--data-dir` 的独立启动三种情形。Antigravity 插件显式传 `${PLUGIN_DATA}`，行为零变化。

### 2. 三份 JSON 平铺，目录自带忽略规则

- `.data/ui-preferences.json`
- `.data/prompt-templates.json`
- `.data/recent-workspaces.json`

新增 `.data/.gitignore`，内容为 `*`，由目录自身保证「整个目录不入库」。同时删除根 `.gitignore` 中已被新位置取代的 `/.github/extensions/matt-local-panel/recent-workspaces.json` 与 `/.github/extensions/matt-local-panel/.recent-workspaces-*.tmp` 两条。

### 3. HTTP 侧改用服务端磁盘真源

- 新增 `GET /api/preferences` 与 `POST /api/preferences`，直接转发 `service.getUiPreferences()` / `service.saveUiPreferences(patch)`，沿用既有的校验与错误文案。
- `http-host-adapter.mjs` 的 `preferences` 改为走这两个端点：`load` 读端点，`save` 与 `reset` 写端点（`reset` 提交全量默认值）。`getHostTheme` / `subscribeHostTheme` 保持不变，仍是浏览器侧能力，用于 `system` 模式跟随宿主明暗。
- 删除 `HTTP_PREFERENCE_STORAGE_KEYS` 及基于 `localStorage` 的偏好读写；`localStorage` 不再作为主题与字号的任何真源。

### 4. 不做迁移

`.data` 切换后，旧位置的 `prompt-templates.json`、`recent-workspaces.json` 不再被读取。经核实当前扩展目录下并不存在 `prompt-templates.json`，`recent-workspaces.json` 仅两条可重选的记录，模板改动都在受版本控制的 `prompt-templates.defaults.json` 里，因此不写任何迁移代码、标记文件或兼容分支。

## 验收标准

- [x] Copilot Canvas 与 `launch-server.cmd` 浏览器中修改主题或任一档字号后，关闭并重新打开面板（端口可不同）仍保持设置。
- [x] `GET /api/preferences` 返回与 `ui-preferences.json` 当前内容一致的四项；`POST /api/preferences` 接受部分字段、拒绝非法值且不覆盖已有合法值。
- [x] 未显式指定数据目录时，三份 JSON 全部写入 `.github/extensions/matt-local-panel/.data/`，扩展根目录不再产生任何状态文件。
- [x] `.data/.gitignore` 存在且内容为 `*`，`git status` 在该目录下不显示任何未跟踪文件。
- [x] Antigravity 插件模式下三份文件仍写入 `${PLUGIN_DATA}`，行为与改动前一致。
- [x] `MATT_PANEL_DATA_DIR` 覆盖仍优先生效，可让多宿主共享同一份配置。
- [x] 全量面板测试通过，且原有「不得写入安装目录」类断言改为针对 `.data` 之外。

## 明确不做（Out of Scope）

- 不做旧位置数据迁移，不保留双读兼容。
- 不把界面偏好按工作区分片存储，主题与字号始终是全局一份。
- 不固定 `launch-server.cmd` 的默认端口，`--port` 保持可选。
- 不改 Antigravity 的 `${PLUGIN_DATA}` 约定，也不改 MCP App 侧的偏好工具契约。
- 不新增依赖，不改动 `prompt-templates.defaults.json` 的内容与版本号。

## 拆票进度

拆成 3 张实施票：

- #01 `.data` 目录解析与 git 隔离（无阻塞）
- #02 HTTP 偏好端点与服务端真源接入（阻塞：#01）
- #03 文档：ADR 0009、GLOSSARY 与 ADR 0004 补充（阻塞：#01、#02）

## Comments

### agent — 2026-12-12T18:28:21.119Z

实施完成（3/3 张实施票已 done），集成分支 `integration/panel-data-dir`。

- 全部 425 项面板测试通过（424 通过 / 1 跳过 / 0 失败），连续多次运行无抖动。
- 代码评审提出 8 项问题，已在 `fix/review` 一并修复：偏好读取失败不再静默、字号滑块落盘防抖、死字段 `storageKey` 移除、Antigravity README 数据目录指引校正、两处测试抖动（随机端口 / git check-ignore 前提）、ADR 0006 失效表述标注、偏好端点注释。
- 额外修复了既有隐患：`port: 0` 可能被内核分配到 WHATWG 禁用端口（如 4045），导致 `node:fetch` 直接报错；现在建服时自动避开，显式传入禁用端口会明确报错。

验收对照：
- [x] 重开面板（端口可变）仍保持主题与字号（`preferences-endpoint.test.mjs`）
- [x] `GET/POST /api/preferences` 契约与磁盘一致、部分更新、非法值 400 且不改文件
- [x] 默认写入 `.github/extensions/matt-local-panel/.data/`，扩展根不再产生状态文件
- [x] `.data/.gitignore` 为 `*`（该文件已入库，故用 `!` 不适用，其自身忽略规则由工具链保证）
- [x] Antigravity 仍写 `${PLUGIN_DATA}`（现有构建与适配器测试覆盖）
- [x] `MATT_PANEL_DATA_DIR` 仍最优先
- [x] 「不得写入安装目录」类断言已改为针对 `.data` 之外

请点规格详情页的「完成」按钮做收口核对。

### agent — 收尾复核

用户确认关闭。复核均在干净的本地长期分支 `main` @ `5eee272`（`5eee27243181c35565847903d72445dd7ab8dee6`）上实跑。

**逐票核查**
- **#01**：`data-directory.mjs` 回退改为 `<扩展目录>/.data`；`panel-service.mjs` 移除显式 `fallbackDirectory: extensionDirectory` 覆盖；新增 `.data/.gitignore`（内容 `*`）；根 `.gitignore` 删除两条被取代规则；`panel-service.test.mjs` / `recent-workspaces.test.mjs` / `launch-server.test.mjs` 断言随之更新。
- **#02**：`server.mjs` 新增 `GET /api/preferences` 与 `POST /api/preferences`（直接转发服务层，沿用既有校验与中文文案，非法值 400 不落盘）；`http-host-adapter.mjs` 的 `load/save/reset` 改走端点，删除 `HTTP_PREFERENCE_STORAGE_KEYS`、`resolveStorage` 与全部 `localStorage` 路径，保留 `getHostTheme` / `subscribeHostTheme`；新增 `tests/preferences-endpoint.test.mjs`。
- **#03**：新增 `docs/adr/0009-panel-data-directory.md`（状态/背景/决策/影响/备选方案，含三条必写拒绝理由）；`0004` 顶部补交叉引用；`GLOSSARY.md` 新增「面板数据目录」「界面偏好」。

**验收逐条核对**
1. 换端口重开仍保持偏好 → `preferences persist across server restarts that share a data directory`。
2. 端点返回与磁盘一致、部分更新、非法值 400 且不改文件 → `preferences-endpoint.test.mjs` 三个用例。
3. 默认写入 `.data/`、扩展根不产生状态文件 → `no state file is written into the extension install directory root`（实跑后根目录无 `prompt-templates.json` / `recent-workspaces.json` / `ui-preferences.json`）。
4. `.data/.gitignore` 为 `*` 且生效 → `git check-ignore --no-index` 双向验证：`.data/x.json` exit 0、安装根 `x.json` exit 1，`-v` 显示命中 `.data/.gitignore:1:*`。
5. Antigravity 仍写 `${PLUGIN_DATA}` → `antigravity-plugin/mcp_config.json` 未改，`antigravity-plugin-build.test.mjs` 覆盖。
6. `MATT_PANEL_DATA_DIR` 优先 → `resolvePanelDataDirectory follows env override > explicit option > fallback directory`。
7. 全量测试通过、安装目录类断言已改 → 见下。

**交付证明**
- 分支与提交：`main` @ `5eee272`，工作区干净（`git status --short` 为空）。
- `node --test .github/extensions/matt-local-panel/tests/*.test.mjs` → exit 0（`425 tests / 424 pass / 0 fail / 1 skipped`）。
- `node scripts/build-mcp-app.mjs` → exit 0（`648.0 KiB`，在限制内）。

**遗留**
- 未推送：`main` 领先 `origin/main` 17 个提交，按用户要求暂不推送。
- 规格非目标项（不迁移旧数据、不分片偏好、不固定端口、不改 `${PLUGIN_DATA}`）均未触碰。
