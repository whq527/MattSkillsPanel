# 03: 定夺 Git 只读采集协议、安全护栏与边缘仓库语义

Type: grilling
Status: resolved
Label: wayfinder:grilling
Blocked by: 01, 02
Assignees: Antigravity
Updated: 2026-12-26 13:14:15

## Question

在[《定夺 AI 会话新建 Worktree 的发现、展示与切换口径》](01-定夺-ai-会话新建-worktree-的发现-展示与切换口径.md)与[《定夺未提交变更、历史提交与 Diff 预览的交互与快捷动作口径》](02-定夺未提交变更-历史提交与-diff-预览的交互与快捷动作口径.md)敲定之后，需要把底层的 `git` 只读采集实现边界、安全护栏、双端传输协议（HTTP + MCP Apps）与所有边缘仓库语义全部锁死，避免实施期出现命令注入、越界读取、Windows 编码乱码、大仓库卡死或四端行为漂移。

需要拍板的决策点：

1. **纯 Node 零依赖执行模型与安全护栏**：
   - 使用 `child_process.spawn('git', args, { shell: false, ... })`（绝不走 shell 拼接），明确必备只读与防注入参数：
     - 环境变量：`GIT_TERMINAL_PROMPT=0`、`GIT_OPTIONAL_LOCKS=0`（及 `--no-optional-locks`），确保永不弹窗卡死、不修改 `.git/index`。
     - 防恶意外挂：`--no-ext-diff`、`--no-textconv`、`--no-renames`（或受控 `-M`），防止不可信仓库通过 `.git/config` / `.gitattributes` 执行外部命令。
     - 路径与编码：`-c core.quotepath=false`、`-c i18n.logOutputEncoding=utf-8`、`--` 参数分隔符（防以 `-` 开头的文件名/路径被当选项注入），Windows 下长路径、中文路径与 CRLF 处理。
   - 超时与并发控制：单次 `git` 子进程超时时间、输出字节上限（超出立即终止子进程并截断）、以及快速切换项目/文件时的在途请求作废策略。
2. **双端传输契约（`panel-host.mjs` + `server.mjs` + `mcp-apps.mjs`）**：
   - 需要新增哪些接口方法（例如：`getGitStatus`、`getGitDiff`、`listGitCommits`、`getGitCommitDetail`、`getGitCommitFileDiff` 等的最小完备拆分），确保列表/摘要轻量、单文件 diff 按需加载，避免在 MCP Apps（`visibility: ["app"]`）通道一次传输超大载荷。
   - 每个接口如何携带与校验视图实例 `instanceId` 及可选的关联 Worktree 观测目标参数（严格按服务端现查的 `git worktree list --porcelain` 白名单 + `realpath` 校验，拒绝客户端传任意路径）。
3. **边缘仓库状态与降级矩阵**：
   - 非 Git 目录（`not-a-repo`）、未安装 `git` 或 `ENOENT`（`git-unavailable`）、权限错误/损坏仓库（`git-error`）。
   - 全新空仓库（Unborn `HEAD` / 0 次提交）：状态条、未提交区、历史空态各自怎么返回与展示。
   - Detached `HEAD`、浅克隆（shallow）、进行中状态（merge / rebase / cherry-pick / revert / bisect）、合并冲突文件（`git status --porcelain=v2` 的 `u` 条目）。
   - 子模块（如本仓库含 `.gitmodules`）：在未提交和提交详情里如何呈现子模块指针变更（不递归展开子模块内部）。
   - **仓库子目录限定**：当已选工作区 `root` 是上级 Git 仓库的子目录时，`git status` / `git diff` / `git log` / `git show` 的 pathspec 精确拼接规则与展示路径归一规则（确保不泄露兄弟目录路径或 diff）。
4. **体积、行数与二进制保护阈值**：
   - 未跟踪文件只读预览（须复核 `realpath` 不越出观测工作树根，拒符号链接越界）、单文件 diff 字节/行数上限、单次提交最大文件列表数、以及二进制文件的判定与返回字段约定。
   - 核查是否需要为此新增一份 ADR（例如记录「Git 只读安全执行边界与关联 Worktree 白名单模型」）。

产出：写入本票 `## Answer` 的完整协议形状、安全护栏清单与边缘状态矩阵（按需补齐 ADR），可直接交棒 `/to-spec`。参考地图：`.scratch/git-status-view/map.md`。

## Answer

经四轮盘问拍板，4 组决策点及 `#01`/`#02` 交棒事项结论如下（面向工作区根 `D:/git/ai/MattSkillsPanel` 落档）：

1. **纯 Node 零依赖执行模型、安全护栏与并发作废**：
   - **执行与防注入基线**：统一使用 `child_process.spawn('git', args, { shell: false, windowsHide: true, cwd, env })`（零 shell 拼接）；固定注入环境变量 `GIT_TERMINAL_PROMPT=0`、`GIT_OPTIONAL_LOCKS=0`、`GIT_PAGER=cat`、`GIT_ASKPASS=`、`SSH_ASKPASS=`（保留用户/系统 gitconfig 以兼容 Windows `core.longpaths` 与 `safe.directory`）；所有命令统一前缀 `--no-optional-locks -c core.quotepath=false -c i18n.logOutputEncoding=utf-8 -c color.ui=never`，diff/show 强制加 `--no-ext-diff --no-textconv -c diff.external= -c core.fsmonitor=false` 与受控重命名检测 `-M` + `-c diff.renameLimit=1000`；所有路径/pathspec 参数置于 `--` 之后（先拒空串、NUL、绝对路径及 `..`），输出按 UTF-8 解码并将 `\r\n` 归一为 `\n`、展示路径统一 `/` 分隔。
   - **超时、熔断与并发作废**：常规查询（`rev-parse`/`worktree list`/`status`/`diff`/`show`）超时 **`10s`**，服务端历史过滤放宽至 **`15s`**，超时即杀进程；列表类原始输出硬上限 **`4 MiB`**，diff 采集原始缓冲 **`512 KiB`** 触达即流式熔断 kill；服务端 Git 只读查询**不阻塞** `panel-service.mjs` 的 `enqueueOn(instance)` 主队列，改用每实例独立只读并发限流（2）并在返回前复核 `instance` 的 `root` 未变化（变更即 409 拒绝）；前端按作用域维护递增请求代数（HTTP 端辅以 `AbortController`）丢弃过期响应。
   - **依据**：本机 `git version 2.52.0.windows.1` 实测 `git --no-optional-locks -c core.quotepath=false -c i18n.logOutputEncoding=utf-8 -c diff.renameLimit=1000 status --porcelain=v2 --branch -uall -z` 与单次 `rev-parse` 稳定通过；核查 `.github/extensions/matt-local-panel/panel-service.mjs`（`enqueueOn`）与 `mcp-app-host-adapter.mjs`（`DEFAULT_MAX_CONCURRENT_TOOL_CALLS = 4`）。
   - **否决备选**：使用 `--no-renames`（与 `#02` 重命名展示冲突）；用 `GIT_CONFIG_GLOBAL=/dev/null` 隔离用户配置（误伤 Windows `longpaths`/`safe.directory`）；把慢 `git` 命令塞进 `enqueueOn` 主串行队列（阻塞「任务 / 文档」与切项目）。

2. **双端传输契约（`panel-host.mjs` + `server.mjs` + `mcp-apps.mjs`）**：
   - **5 个对称只读接口**：在 `panel-host.mjs` `REQUIRED_TRANSPORT_METHODS` 新增 5 个方法，对称映射 `server.mjs`（`POST /api/git/*`，强校验同源与 `x-panel-instance`）与 `mcp-apps.mjs`（`panel_git_*`，`visibility: ["app"]` 对模型隐藏，必传 `instanceId`），全部复用现有 `isInstanceExpiredResponse` 自动恢复链：
     1. `getGitStatus({ worktreeId? })` ↔ `/api/git/status` ↔ `panel_git_status`
     2. `getGitDiff({ worktreeId?, scope, path, oldPath? })` ↔ `/api/git/diff` ↔ `panel_git_diff`（`scope`: `staged` | `unstaged` | `untracked` | `conflict`）
     3. `listGitCommits({ worktreeId?, limit?, skip?, query? })` ↔ `/api/git/commits` ↔ `panel_git_commits`（默认 `limit=50`、上限 `100`）
     4. `getGitCommitDetail({ worktreeId?, hash })` ↔ `/api/git/commit` ↔ `panel_git_commit`（单次 `git show --first-parent -m --raw --numstat -z` 返回元信息与扁平变更文件清单，不含 diff）
     5. `getGitCommitFileDiff({ worktreeId?, hash, path, oldPath? })` ↔ `/api/git/commit-diff` ↔ `panel_git_commit_diff`（`--first-parent -m --patch`）
   - **不透明 `worktreeId` 白名单与失效回退**：客户端永不回传工作树路径，服务端每次 `getGitStatus` 按 `git worktree list --porcelain` 规范化真实路径生成确定性不透明 ID（`wt_<16hex>`，列表仍带 `path` 供展示与复制）；每次请求现查 porcelain 重建白名单并复核非 `bare`、非 `prunable`、`realpath` 目录可读，格式非法一律 `400`；失效时 `getGitStatus({ worktreeId })` 直接回退采集当前项目工作树并附带 `worktreeFallback: { reason, previousWorktreeId, message }`，其余 4 个明细接口返 `status: 409, code: 'WORKTREE_UNAVAILABLE'` 驱动前端回退刷新。
   - **服务端 `git log` 过滤与「打开原文件」宿主边界**：`listGitCommits` 过滤采用单次流式 `git log` + Node 侧大小写不敏感纯子串 OR 匹配（完整说明 `%B` / 作者名邮箱 `%an`/`%ae` / 40 位 hash 前缀 `%H`），凑足 `skip + limit + 1` 早停，扫描上限 **`5000`** 条（或触达 `15s` / `4 MiB`）时返回 `searchTruncated: true` + 已扫条数；`panel-host.mjs` 新增独立能力 `canOpenGitFile` 与 `openGitFile({ worktreeId?, path })`，**仅 HTTP / VS Code 宿主启用**（`POST /api/git/open-file`，经白名单工作树 + 子目录 + 逐段 `lstat` 禁符号链接 + `realpath` 复核后调 `openFile`），**MCP Apps 宿主（Antigravity / Codex）首版固定 `canOpenGitFile = false`** 且不新增任意源码路径解析 MCP 工具。
   - **依据**：核查 `panel-host.mjs`（`canOpenDocInBrowser` 能力模式）、`server.mjs`、`mcp-apps.mjs`、`http-host-adapter.mjs`、`mcp-app-host-adapter.mjs`，及本机实测 `git show --first-parent -m --raw --numstat` 单次输出模式/状态/增删行数。
   - **否决备选**：客户端直接传工作树路径（路径穿越与 Windows 大小写不一致风险）；用 `git log --grep --author`（AND 逻辑且无 hash 前缀匹配）；合并 commit detail 与全文件 diff 为单一接口（MCP Apps 大载荷风险）；在 MCP Apps 侧开放任意源码 `file://` 解析工具或复用仅限项目文档白名单的 `openDocFile`。

3. **边缘仓库状态与降级矩阵**：
   - **6 态仓库枚举（`repoState`）**：`getGitStatus` 对可预期环境态统一返回 `200` + 判别字段：`ready`、`unborn`（`# branch.oid (initial)`，状态条示初始分支 + `尚无提交`，已暂存 `git diff --cached` 对比空树与未跟踪预览均正常可用，`listGitCommits` 直接返空数组不报错）、`not-a-repo`、`git-unavailable`（`ENOENT`）、`git-error`（权限/`dubious ownership`/损坏/超时，绝不代改用户 gitconfig）、`subdir-missing`（关联工作树缺少当前项目同相对子目录，显式提示并保留切换器，不放宽全仓）。
   - **特殊状态与子模块**：Detached `HEAD` 与浅克隆（`isShallow`）由单次 `rev-parse --show-toplevel --show-prefix --git-dir --is-shallow-repository` 与 `porcelain=v2 -z` 采全；进行中操作（`rebase`/`merge`/`cherry-pick`/`revert`/`bisect`）基于 `rev-parse --git-dir`（兼容关联工作树独立目录）只读检查哨兵文件（零额外子进程）；合并冲突（`porcelain=v2` 的 `u` 条目）归入首分组附中文冲突类型标签，点开以带行号纯文本只读视图读取工作区文件并高亮 `<<<<<<<`/`=======`/`>>>>>>>` 冲突标记（工作区已删或二进制则显式占位，不硬塞三栏 `diff --cc`）；子模块（`160000` / `S...`）绝不递归展开也不进入内部执行 `git`，标 `isSubmodule: true`，点开展现主仓指针变更与未提交/未跟踪状态摘要。
   - **仓库子目录限定（`scopePrefix`）**：通过 `rev-parse` + `realpath` 计算相对前缀，关联工作树逐段 `lstat` 校验该相对子目录真实存在无符号链接越界；所有 `git` 命令以观测工作树根为 `cwd` 并在 `--` 后强制附加 `<scopePrefix>`；单文件接口接收相对当前工作区路径、服务端拼回 `<scopePrefix><relPath>` 二次断言不越界；所有响应出口的 `path`/`oldPath` 均剥离 `scopePrefix`，跨子目录重命名丢弃越界 `oldPath` 归一为 `A`/`D`，彻底杜绝兄弟目录路径与内容泄露。
   - **依据**：`docs/adr/0007-environment-facts-vs-content-facts.md`、`workspace.mjs`（`isWithin`/`lstat`/`realpath`）、`#01`/`#02` 决议及本机 `git status --porcelain=v2 --branch -uall -z` 与 `rev-parse` 实测。
   - **否决备选**：把非仓库/空仓/未装 git 混成模糊 `500`；将三栏 `diff --cc` 硬塞进双行号 Unified Diff 渲染器；递归扫描子模块内部；子目录模式下在界面保留仓根全路径或暴露跨边界 `oldPath`。

4. **体积、行数、二进制保护阈值与领域文档收口**：
   - **流式磁盘护栏与二进制判定**：未跟踪与冲突文本读取沿用 `workspace.mjs` 逐段 `lstat` 禁符号链接 + `realpath` 校验，改用 `fs.open` + `handle.read` 按上限字节分块流式只读（绝不整文件 `readFile`）；Git diff / commit 以 Git 原生二进制标记为准，磁盘文件检查首批最多 `8 KiB` 含 NUL 字节（`0x00`）即判二进制不下发正文。
   - **统一返回字段与保护阈值**：单文件预览统一返回 `kind`（`'diff' | 'text' | 'conflict-text' | 'binary' | 'submodule' | 'rename-only' | 'mode-only' | 'empty'`）、`isBinary`、`truncated`、`truncatedReason`（`'bytes' | 'lines' | null`）、`shownLines`、`additions`/`deletions` 及按需元数据（`conflictType`/`submoduleSummary`/`oldMode`/`newMode`）。阈值锁定为：
     - 单文件 Diff / 未跟踪 / 冲突预览：**`256 KiB` 或 `2000` 行**（原始子进程采集 `512 KiB` 熔断），按完整行截断不提供绕过按钮；
     - 未提交文件清单（`getGitStatus`）：最多 **`2000` 条**，超限按 `合并冲突 → 已暂存 → 未暂存 → 未跟踪` 优先级保留并标 `entriesTruncated: true`；
     - 单次历史提交变更文件清单（`getGitCommitDetail`）：最多 **`500` 个文件**，超限标 `filesTruncated: true` 与 `totalFileCount`。
   - **ADR 与术语收口**：已新增统一 ADR `docs/adr/0014-git-readonly-execution-and-worktree-boundary.md`（汇合 `#01`/`#02`/`#03` 的只读执行护栏、独立并发、`worktreeId` 白名单、子目录隔离与 `canOpenGitFile` 宿主边界）；`GLOSSARY.md` 维持 `#01` 已落定的 3 个核心领域术语（**Git 视图**、**关联工作树**、**观测工作树**），不追加通用 Git/实现词条。
   - **依据**：`workspace.mjs`、`project-docs.mjs`（`MAX_DOCS = 2000`）、`docs/agents/domain.md` 与 `domain-modeling` ADR 三门槛。
   - **否决备选**：对未跟踪文件整文件 `fs.readFile`（大日志/压缩包 OOM）；未提交超限时随机或按字母顺序截断（海量未跟踪产物会挤掉真实冲突与已改文件）；重复拆分多份零碎 ADR 或将实现字段写入 `GLOSSARY.md`。

### 下游交棒（无需新建额外子票）
- 三张决策票 `#01`、`#02`、`#03` 均已 `resolved`；剩余开放票仅剩可丢弃原型票 `#04`（`04-宽窄栏-git-视图与-diff-worktree-交互可丢弃原型.md`），本票产出的完整协议、护栏与边缘矩阵配合 `docs/adr/0014-git-readonly-execution-and-worktree-boundary.md` 可直接作为 `/to-spec` 的输入。

## Comments

### agent — 2026-12-26T05:14:15.373Z

决策修订（2026-12-26）：维护者确认 Antigravity / Codex 既有票面与文档文件打开链路正常，原「MCP Apps 禁用 Git 打开原文件」决议已由 ADR 0014 修订记录与规格当前正文取代：两端同样启用，经 app-only `panel_resolve_git_file` 复用未提交白名单/路径校验后沿用宿主既有文件打开协议；仍不开放任意源码路径解析工具，也不复用 `openDocFile`。
本票历史正文保留作原决议记录，不重开；当前口径以规格与 ADR 0014 为准。

